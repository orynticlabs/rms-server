import { Body, Controller, Param, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { ApiException } from '../common/envelope/api.exception.js';
import { ProvisioningService } from './provisioning.service.js';
import { WebhookSecretGuard } from './webhook-secret.guard.js';

interface ProvisionTenantBody {
  businessName?: unknown;
  ownerName?: unknown;
  email?: unknown;
  passwordHash?: unknown;
}

interface UpdateEntitlementsBody {
  planSlug?: unknown;
  planName?: unknown;
  featureKeys?: unknown;
}

interface CreateApiCredentialBody {
  tokenHash?: unknown;
  scopes?: unknown;
  expiresAt?: unknown;
}

interface UpdateApiCredentialStatusBody {
  status?: unknown;
}

const EMAIL_RE = /^\S+@\S+\.\S+$/;
// bcrypt hash shape ($2a$/$2b$/$2y$...) — this endpoint only ever accepts an already-hashed
// password, never plaintext, so the caller (orynticlabs-web) is forced to hash it first.
const BCRYPT_RE = /^\$2[aby]\$/;

@Controller('provisioning')
@UseGuards(WebhookSecretGuard)
export class ProvisioningController {
  constructor(private readonly provisioning: ProvisioningService) {}

  @Post('tenants')
  async provisionTenant(@Body() body: ProvisionTenantBody) {
    const businessName = typeof body?.businessName === 'string' ? body.businessName.trim() : '';
    const ownerName = typeof body?.ownerName === 'string' ? body.ownerName.trim() : '';
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    const passwordHash = typeof body?.passwordHash === 'string' ? body.passwordHash : '';

    if (!businessName) throw new ApiException(400, 'INVALID_BUSINESS_NAME', 'businessName is required.');
    if (!ownerName) throw new ApiException(400, 'INVALID_OWNER_NAME', 'ownerName is required.');
    if (!email || !EMAIL_RE.test(email)) throw new ApiException(400, 'INVALID_EMAIL', 'A valid email is required.');
    if (!passwordHash || !BCRYPT_RE.test(passwordHash)) {
      throw new ApiException(400, 'INVALID_PASSWORD_HASH', 'passwordHash must be a bcrypt hash — hash it before sending, never send a plaintext password.');
    }

    return this.provisioning.provisionTenant({ businessName, ownerName, email, passwordHash });
  }

  @Put('tenants/:id/entitlements')
  async updateEntitlements(@Param('id') id: string, @Body() body: UpdateEntitlementsBody) {
    const planSlug = typeof body?.planSlug === 'string' ? body.planSlug.trim() : '';
    const planName = typeof body?.planName === 'string' ? body.planName.trim() : '';
    const featureKeys = Array.isArray(body?.featureKeys) ? body.featureKeys.filter((k): k is string => typeof k === 'string') : null;

    if (!planSlug) throw new ApiException(400, 'INVALID_PLAN_SLUG', 'planSlug is required.');
    if (!planName) throw new ApiException(400, 'INVALID_PLAN_NAME', 'planName is required.');
    if (!featureKeys) throw new ApiException(400, 'INVALID_FEATURE_KEYS', 'featureKeys must be an array of strings.');

    await this.provisioning.updateEntitlements(id, { planSlug, planName, featureKeys });
    return { updated: true };
  }

  @Post('tenants/:id/api-credentials')
  async createApiCredential(@Param('id') id: string, @Body() body: CreateApiCredentialBody) {
    const tokenHash = typeof body?.tokenHash === 'string' ? body.tokenHash.trim() : '';
    const scopes = Array.isArray(body?.scopes) ? body.scopes.filter((s): s is string => typeof s === 'string') : null;
    const expiresAt = typeof body?.expiresAt === 'string' ? new Date(body.expiresAt) : undefined;

    if (!tokenHash) throw new ApiException(400, 'INVALID_TOKEN_HASH', 'tokenHash is required.');
    if (!scopes) throw new ApiException(400, 'INVALID_SCOPES', 'scopes must be an array of strings.');

    await this.provisioning.createApiCredential(id, { tokenHash, scopes, expiresAt });
    return { created: true };
  }

  @Patch('tenants/:id/api-credentials/:tokenHash')
  async updateApiCredentialStatus(
    @Param('id') id: string,
    @Param('tokenHash') tokenHash: string,
    @Body() body: UpdateApiCredentialStatusBody,
  ) {
    const status = typeof body?.status === 'string' ? body.status.trim() : '';
    if (!status) throw new ApiException(400, 'INVALID_STATUS', 'status is required.');

    await this.provisioning.updateApiCredentialStatus(id, tokenHash, status);
    return { updated: true };
  }
}
