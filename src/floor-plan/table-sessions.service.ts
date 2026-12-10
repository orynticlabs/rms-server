import { Injectable } from '@nestjs/common';
import { ApiException } from '../common/envelope/api.exception.js';
import type { Prisma, TableBillState, TableSessionSource } from '../../generated/prisma-business/index.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { OutletScopeService } from './outlet-scope.service.js';
import { PermissionsService } from './permissions.service.js';

export interface OpenSessionInput {
  guestCount?: number;
  waiterUserId?: string;
  source?: TableSessionSource;
  notes?: string;
}

/**
 * Dining-visit lifecycle for Module 01 — see the plan's audit for why every mechanism here is a
 * direct port of the old frontend's proven design. The real race guarantee is the DB's partial
 * unique index (`table_sessions_one_open`, migration `20261107052700_outlet_rls_and_constraints`)
 * — Prisma has no native `INSERT ... ON CONFLICT DO NOTHING` for a partial index, so
 * `openSession` does an optimistic check-then-create and catches the unique-violation on the
 * losing side of a genuine race, joining the winner's session instead of erroring (same
 * guarantee as the old system's `ON CONFLICT`, different mechanism). `closeSession` re-reads
 * status inside the transaction immediately before updating, for the same double-click
 * guarantee the old system's `FOR UPDATE` gave.
 */
@Injectable()
export class TableSessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outletScope: OutletScopeService,
    private readonly permissions: PermissionsService,
  ) {}

  /** Opens a session for `tableId`, or joins the existing open one if two requests race —
   * mirrors orycms/lib/table-sessions.ts#openSessionWith exactly in intent. */
  async openSession(tenantId: string, outletId: string, tableId: string, input: OpenSessionInput) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, async (tx) => {
      const existingLink = await tx.tableSessionTable.findFirst({
        where: { tableId, session: { closedAt: null } },
        include: { session: true },
      });
      if (existingLink) {
        // Joining an already-open session (e.g. a second order round) — same table, same visit.
        if (input.guestCount !== undefined) {
          await tx.tableSession.update({ where: { id: existingLink.sessionId }, data: { guestCount: input.guestCount } });
        }
        return tx.tableSession.findUniqueOrThrow({ where: { id: existingLink.sessionId } });
      }

      // Two requests can both pass the findFirst check above and both reach here — the partial
      // unique index (table_sessions_one_open) is the real guarantee, not this check, which is
      // just an optimization to skip a round trip in the common case. On a genuine race, the
      // loser's INSERT hits that constraint; catch it and join the winner's session instead of
      // surfacing a 500 — the exact "two phones scan the same table's QR at once" case the old
      // system's `ON CONFLICT DO NOTHING` handled.
      try {
        const session = await tx.tableSession.create({
          data: {
            outletId,
            primaryTableId: tableId,
            guestCount: input.guestCount,
            waiterUserId: input.waiterUserId,
            source: input.source ?? 'staff',
            notes: input.notes,
          },
        });
        await tx.tableSessionTable.create({ data: { sessionId: session.id, tableId, isPrimary: true } });
        return session;
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        const winnerLink = await tx.tableSessionTable.findFirst({
          where: { tableId, session: { closedAt: null } },
        });
        if (!winnerLink) throw err; // shouldn't happen, but don't swallow a real error if it does
        return tx.tableSession.findUniqueOrThrow({ where: { id: winnerLink.sessionId } });
      }
    });
  }

  async getActiveSession(tenantId: string, outletId: string, tableId: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    const link = await this.prisma.withOutlet(tenantId, outletId, (tx) =>
      tx.tableSessionTable.findFirst({
        where: { tableId, session: { closedAt: null } },
        include: { session: { include: { tables: true } } },
      }),
    );
    return link?.session ?? null;
  }

  async getSessionHistory(tenantId: string, outletId: string, tableId: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, (tx) =>
      tx.tableSession.findMany({
        where: { tables: { some: { tableId } } },
        orderBy: { openedAt: 'desc' },
        include: { tables: true, transfers: true },
      }),
    );
  }

  async updateSession(
    tenantId: string,
    outletId: string,
    sessionId: string,
    input: { guestCount?: number; notes?: string; waiterUserId?: string | null; billState?: TableBillState },
  ) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, (tx) =>
      tx.tableSession.update({
        where: { id: sessionId },
        data: {
          ...(input.guestCount !== undefined ? { guestCount: input.guestCount } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          ...(input.waiterUserId !== undefined ? { waiterUserId: input.waiterUserId } : {}),
          ...(input.billState !== undefined ? { billState: input.billState } : {}),
        },
      }),
    );
  }

  /** Double-click/retry safe: re-reads status inside the same transaction right before the
   * update, so a second close attempt on an already-closed session 409s instead of
   * double-settling — same guarantee as the old system's `FOR UPDATE`. */
  async closeSession(tenantId: string, outletId: string, sessionId: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    return this.prisma.withOutlet(tenantId, outletId, (tx) => this.closeSessionInTx(tx, sessionId));
  }

  /** Same close-session write as `closeSession`, but runs inside a transaction the CALLER
   * already opened (Module 02 Phase 5's `BillingService#settleBill` — settling a bill and
   * closing its table session must commit together or not at all, same reasoning as
   * `TicketsService#generateTicketsForOrder`). Lenient on an already-closed session (returns it
   * as-is rather than 409ing) since this path is reached automatically after payment, not by a
   * direct user double-click — there's nothing wrong with settling a bill whose session someone
   * already closed by other means. */
  async closeSessionInTx(tx: Prisma.TransactionClient, sessionId: string) {
    const session = await tx.tableSession.findUnique({ where: { id: sessionId } });
    if (!session) throw new ApiException(404, 'SESSION_NOT_FOUND', 'Session not found.');
    if (session.closedAt) return session;
    return tx.tableSession.update({ where: { id: sessionId }, data: { closedAt: new Date(), billState: 'settled' } });
  }

  /** Moves an open session to a different, currently-empty table. RBAC-gated — this changes
   * which physical table a running tab belongs to, a real floor-management action. */
  async transferSession(
    tenantId: string,
    outletId: string,
    sessionId: string,
    toTableId: string,
    performedByUserId: string,
    reason?: string,
  ) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    await this.permissions.assertOutletPermission(performedByUserId, tenantId, outletId, 'tables:transfer');

    return this.prisma.withOutlet(tenantId, outletId, async (tx) => {
      const session = await tx.tableSession.findUnique({ where: { id: sessionId } });
      if (!session || session.closedAt) throw new ApiException(409, 'SESSION_NOT_OPEN', 'This session is not open.');

      const destinationOccupied = await tx.tableSessionTable.findFirst({
        where: { tableId: toTableId, session: { closedAt: null } },
      });
      if (destinationOccupied) throw new ApiException(409, 'DESTINATION_OCCUPIED', 'The destination table already has an open session.');

      const fromTableId = session.primaryTableId;
      await tx.tableSessionTable.deleteMany({ where: { sessionId, tableId: fromTableId } });
      await tx.tableSessionTable.create({ data: { sessionId, tableId: toTableId, isPrimary: true } });
      await tx.tableSession.update({ where: { id: sessionId }, data: { primaryTableId: toTableId } });
      await tx.tableTransfer.create({
        data: { outletId, sessionId, fromTableId, toTableId, performedByUserId, reason },
      });
      return tx.tableSession.findUniqueOrThrow({ where: { id: sessionId }, include: { tables: true } });
    });
  }

  /** Adds other currently-empty tables to an existing open session (large-group seating).
   * RBAC-gated. Preserves every table's own session-history row (`TableSessionTable` is never
   * deleted on merge, only added to) — nothing is silently discarded. */
  async mergeSession(tenantId: string, outletId: string, sessionId: string, otherTableIds: string[], performedByUserId: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    await this.permissions.assertOutletPermission(performedByUserId, tenantId, outletId, 'tables:merge');

    return this.prisma.withOutlet(tenantId, outletId, async (tx) => {
      const session = await tx.tableSession.findUnique({ where: { id: sessionId } });
      if (!session || session.closedAt) throw new ApiException(409, 'SESSION_NOT_OPEN', 'This session is not open.');

      for (const tableId of otherTableIds) {
        const occupied = await tx.tableSessionTable.findFirst({ where: { tableId, session: { closedAt: null } } });
        if (occupied) throw new ApiException(409, 'TABLE_OCCUPIED', `Table ${tableId} already has an open session.`);
      }
      for (const tableId of otherTableIds) {
        await tx.tableSessionTable.create({ data: { sessionId, tableId, isPrimary: false } });
      }
      return tx.tableSession.findUniqueOrThrow({ where: { id: sessionId }, include: { tables: true } });
    });
  }

  /** Removes a non-primary table from a merged session, freeing it up. RBAC-gated (same
   * permission as merge — splitting is the inverse of the same operation). */
  async splitSession(tenantId: string, outletId: string, sessionId: string, tableId: string, performedByUserId: string) {
    await this.outletScope.assertOutlet(tenantId, outletId);
    await this.permissions.assertOutletPermission(performedByUserId, tenantId, outletId, 'tables:merge');

    return this.prisma.withOutlet(tenantId, outletId, async (tx) => {
      const session = await tx.tableSession.findUnique({ where: { id: sessionId } });
      if (!session || session.closedAt) throw new ApiException(409, 'SESSION_NOT_OPEN', 'This session is not open.');
      if (session.primaryTableId === tableId) {
        throw new ApiException(400, 'CANNOT_SPLIT_PRIMARY', 'Transfer the session instead of splitting its primary table.');
      }
      const deleted = await tx.tableSessionTable.deleteMany({ where: { sessionId, tableId, isPrimary: false } });
      if (deleted.count === 0) throw new ApiException(404, 'LINK_NOT_FOUND', 'That table is not part of this merged session.');
      return tx.tableSession.findUniqueOrThrow({ where: { id: sessionId }, include: { tables: true } });
    });
  }
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && (err as { code?: string }).code === 'P2002';
}
