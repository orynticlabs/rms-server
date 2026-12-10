import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller.js';
import { CombinedAuthGuard } from './combined-auth.guard.js';
import { CredentialsService } from './credentials.service.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import { SessionGuard } from './session.guard.js';
import { SessionService } from './session.service.js';
import { TokenController } from './token.controller.js';
import { TokenService } from './token.service.js';
import { UsersService } from './users.service.js';

@Module({
  imports: [
    JwtModule.register({
      secret: requireSecret(),
      signOptions: { algorithm: 'HS256' },
    }),
  ],
  controllers: [AuthController, TokenController],
  providers: [
    SessionService,
    UsersService,
    CredentialsService,
    SessionGuard,
    TokenService,
    JwtAuthGuard,
    CombinedAuthGuard,
  ],
  exports: [SessionService, SessionGuard, TokenService, JwtAuthGuard, CombinedAuthGuard],
})
export class AuthModule {}

function requireSecret(): string {
  const secret = process.env.JWT_ACCESS_SECRET;
  if (!secret) throw new Error('JWT_ACCESS_SECRET is not configured.');
  return secret;
}
