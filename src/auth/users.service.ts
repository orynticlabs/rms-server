import { Injectable } from '@nestjs/common';
import { AuthPrismaService } from '../prisma/auth-prisma.service.js';

export interface LocalUser {
  id: string;
  tenantId: string;
  name: string;
  email: string;
  passwordHash: string;
}

/** Port of restaurant-cafe-frontend/orycms/lib/users.ts, re-platformed onto the User model
 * (Tenant/Outlet/RBAC redesign — see plan). */
@Injectable()
export class UsersService {
  constructor(private readonly prisma: AuthPrismaService) {}

  async findByEmail(email: string): Promise<LocalUser | null> {
    const user = await this.prisma.user.findFirst({
      where: { email: { equals: email.trim(), mode: 'insensitive' } },
    });
    if (!user) return null;
    return {
      id: user.id,
      tenantId: user.tenantId,
      name: user.name,
      email: user.email,
      passwordHash: user.passwordHash,
    };
  }

  async updatePassword(email: string, passwordHash: string): Promise<void> {
    await this.prisma.user.updateMany({
      where: { email: { equals: email.trim(), mode: 'insensitive' } },
      data: { passwordHash, updatedAt: new Date() },
    });
  }
}
