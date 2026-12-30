import {
  Injectable,
  Logger,
  UnauthorizedException,
  ConflictException,
  ForbiddenException,
  BadRequestException,
  NotFoundException,
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { SupabaseService } from '../../database/supabase.service.js';
import { GeolocationService } from '../../common/services/geolocation.service.js';
import { parseUserAgent, formatDeviceForEmail } from '../../common/utils/user-agent.parser.js';
import {
  hashPassword,
  verifyPassword,
  type PasswordHashOptions,
} from '../../common/utils/password.js';
import { randomBytes, createHash } from 'crypto';
import jwt from 'jsonwebtoken';
import type { Request } from 'express';
import {
  RegisterCodeDto,
  GoogleLoginDto,
  RegisterClientDto,
  RegisterProviderDto,
  LoginDto,
  RefreshDto,
  LogoutDto,
  ForgotPasswordDto,
  ResetPasswordDto,
} from './dto/auth.dto.js';
import { USER_ROLES } from '../../common/auth/roles.js';
import { resolveUserName } from '../../common/utils/user-name.js';
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;

/**
 * Valid argon2id PHC hash of a throwaway password, used to burn the same
 * verification time when the identifier matches no account. Without it an
 * unknown email/phone returns 401 in a few ms while a known account takes
 * ~1s+ for argon2 — a timing side channel that reveals account existence.
 */
const DUMMY_PASSWORD_HASH =
  '$argon2id$v=19$m=65536,t=3,p=4$h+YhywxqNrp9RVGTcTKWaQ$BeH4I8s2O7/Os7JdMTqSEMZ6KCf7fG4GC4zauv9YDGg';

interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface SafeUser {
  id: string;
  email: string;
  phone: string | null;
  firstName: string;
  lastName: string;
  fullName: string;
  avatarUrl: string | null;
  role: string;
  roles: string[];
  status: string;
  isActive: boolean;
  preferredLanguage: string;
  lastLoginAt: Date | null;
  emailVerifiedAt: Date | null;
  phoneVerifiedAt: Date | null;
}
import { OtpService } from '../otp/otp.service.js';
import { OtpChannel, OtpPurpose } from '../otp/interfaces/otp.interface.js';
import { isFakeEmail } from '../../common/fake-email.js';
import { verifyGoogleIdToken } from '../../common/google-token.js';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private supabase: SupabaseService,
    private config: ConfigService,
    private eventEmitter: EventEmitter2,
    private otp: OtpService,
    private geolocation: GeolocationService,
  ) {}

  // ---------- helpers ----------

  private get accessSecret(): string {
    return this.config.get<string>('auth.accessSecret', '');
  }

  private get accessExpiration(): string {
    return this.config.get<string>('auth.accessExpiration', '15m');
  }

  private get refreshExpiration(): string {
    return this.config.get<string>('auth.refreshExpiration', '7d');
  }

  private get resetSecret(): string {
    return this.config.get<string>('auth.secret', this.accessSecret);
  }

  private get argon2Opts(): PasswordHashOptions {
    return {
      memoryCost: this.config.get<number>('auth.argon2MemoryCost', 65536),
      timeCost: this.config.get<number>('auth.argon2TimeCost', 3),
      parallelism: this.config.get<number>('auth.argon2Parallelism', 4),
    };
  }

  /** Real sign-ups only in production; local tests keep their example.com accounts. */
  private rejectFakeEmail(email: string): void {
    if (process.env.NODE_ENV === 'production' && isFakeEmail(email)) {
      throw new BadRequestException('Adresse e-mail non valide');
    }
  }

  private normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
  }

  private normalizePhone(phone: string): string {
    return phone.replace(/\s/g, '').trim();
  }

  /**
   * Canonical E.164-style form used when STORING a phone at registration.
   * Tunisian numbers are normalized to +216XXXXXXXX (accepting local 8-digit,
   * 216-prefixed and +-prefixed input); other numbers keep +<digits>.
   * Lookup stays tolerant via phoneCandidates(), so legacy rows stored in
   * any format remain reachable — only new writes converge on one format.
   */
  private toCanonicalPhone(phone: string): string {
    const digits = phone.replace(/\D/g, '');
    if (!digits) return this.normalizePhone(phone);
    if (digits.startsWith('216') && digits.length === 11) {
      return `+216${digits.slice(3)}`;
    }
    if (digits.length === 8) {
      return `+216${digits}`;
    }
    return `+${digits}`;
  }

  /**
   * Build the set of phone representations to try when matching a login
   * identifier against the stored `users.phone` column. Phones are stored
   * exactly as entered at registration, so a Tunisian number typed in local
   * (8-digit), national (216XXXXXXXX) or international (+216XXXXXXXX) form must
   * all resolve to the same user. Only full, exact candidates are produced so
   * partial numbers never match.
   */
  private phoneCandidates(input: string): string[] {
    const compact = this.normalizePhone(input);
    const digits = compact.replace(/\D/g, '');
    const candidates = new Set<string>();
    if (compact) candidates.add(compact);
    if (digits) {
      candidates.add(digits);
      if (digits.startsWith('216') && digits.length === 11) {
        const national = digits.slice(3); // drop country code
        candidates.add(`+216${national}`);
        candidates.add(`216${national}`);
        candidates.add(national); // bare 8-digit local form
      } else if (digits.length === 8) {
        // Local Tunisian national number → international forms
        candidates.add(`+216${digits}`);
        candidates.add(`216${digits}`);
      }
    }
    return [...candidates];
  }

  /**
   * Resolve a phone identifier to a single user, trying each candidate format.
   * Returns null when nothing matches OR when the phone is ambiguous (more than
   * one distinct active user), so callers can respond with a generic error
   * instead of leaking account existence or throwing a 500.
   */
  private async findUserByPhoneIdentifier(raw: string): Promise<any | null> {
    const matches = new Map<string, any>();
    // Candidates are independent lookups — run them concurrently instead of
    // paying one PostgREST round trip per phone format.
    const results = await Promise.all(
      this.phoneCandidates(raw).map((candidate) =>
        this.supabase.findAuthUsersByPhone(candidate).catch(() => [] as any[]),
      ),
    );
    for (const rows of results) {
      for (const row of rows ?? []) {
        if (row && !row.deleted_at) matches.set(row.id, row);
      }
    }
    if (matches.size === 0) return null;
    if (matches.size > 1) {
      this.logger.warn(
        'Ambiguous login: phone identifier matched more than one account',
      );
      return null;
    }
    return [...matches.values()][0];
  }

  /**
   * Resolve an email identifier to a single non-deleted user. Returns null
   * when nothing matches OR when the email is ambiguous (more than one
   * distinct active account — possible only if the unique index was skipped
   * because of legacy duplicates), so callers answer with the same generic
   * error instead of picking an arbitrary account or throwing a 500.
   */
  private async findUserByEmailIdentifier(raw: string): Promise<any | null> {
    const rows = await this.supabase.findAuthUsersByEmail(raw);
    const matches = new Map<string, any>();
    for (const row of rows ?? []) {
      if (row && !row.deleted_at) matches.set(row.id, row);
    }
    if (matches.size === 0) return null;
    if (matches.size > 1) {
      this.logger.warn(
        'Ambiguous login: email identifier matched more than one account',
      );
      return null;
    }
    return [...matches.values()][0];
  }

  private validatePassword(password: string): void {
    if (password.length < 8) {
      throw new BadRequestException(
        'Le mot de passe doit contenir au moins 8 caractères',
      );
    }
    if (!/[A-Za-z]/.test(password)) {
      throw new BadRequestException(
        'Le mot de passe doit contenir au moins une lettre',
      );
    }
    if (!/[0-9]/.test(password)) {
      throw new BadRequestException(
        'Le mot de passe doit contenir au moins un chiffre',
      );
    }
  }

  private validatePhone(phone: string): void {
    const normalized = this.normalizePhone(phone);
    if (!/^\+?[0-9]{7,15}$/.test(normalized)) {
      throw new BadRequestException('Format de téléphone invalide');
    }
  }

  private parseDurationMs(value: string): number {
    const match = String(value).match(/^(\d+)([smhd])?$/);
    if (!match) return 7 * 24 * 60 * 60 * 1000;
    const num = parseInt(match[1], 10);
    const mult: Record<string, number> = {
      s: 1000,
      m: 60_000,
      h: 3_600_000,
      d: 86_400_000,
    };
    return num * (mult[match[2] ?? ''] ?? 1000);
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private isLocked(user: any): boolean {
    if (!user?.locked_until) return false;
    return new Date(user.locked_until).getTime() > Date.now();
  }

  private isActiveUser(user: any): boolean {
    return !user.deleted_at && user.status === 'ACTIVE' && !this.isLocked(user);
  }

  private async buildSafeUser(
    user: any,
    profileHint?: any,
  ): Promise<SafeUser> {
    // Callers that just provisioned the profile pass it back so registration
    // does not pay a second profile lookup + verification-status resolution.
    const profile =
      profileHint !== undefined
        ? profileHint
        : user.role === USER_ROLES.CLIENT
          ? await this.supabase.findClientProfileByUserId(user.id)
          : await this.supabase.findProviderProfileByUserId(user.id);
    const { firstName, lastName, fullName } = resolveUserName(user, profile);
    return {
      id: user.id,
      email: user.email,
      phone: user.phone ?? null,
      firstName,
      lastName,
      fullName,
      avatarUrl: user.avatar_url ?? null,
      role: user.role,
      roles: [user.role],
      status: user.status,
      isActive: this.isActiveUser(user),
      preferredLanguage: user.locale ?? 'fr',
      lastLoginAt: user.last_login_at ? new Date(user.last_login_at) : null,
      emailVerifiedAt: user.email_verified_at
        ? new Date(user.email_verified_at)
        : null,
      phoneVerifiedAt: user.phone_verified_at
        ? new Date(user.phone_verified_at)
        : null,
    };
  }

  private signAccessToken(user: any): {
    accessToken: string;
    expiresIn: number;
  } {
    const expiresInSec = Math.floor(
      this.parseDurationMs(this.accessExpiration) / 1000,
    );
    const accessToken = jwt.sign(
      { sub: user.id, role: user.role, email: user.email },
      this.accessSecret,
      {
        expiresIn: expiresInSec,
        issuer: this.config.get<string>('auth.accessIssuer', 'trustmove'),
        audience: this.config.get<string>(
          'auth.accessAudience',
          'trustmove-api',
        ),
      },
    );
    return { accessToken, expiresIn: expiresInSec };
  }

  private async createSession(userId: string, req?: Request): Promise<string> {
    const refreshToken = randomBytes(48).toString('base64url');
    const expiresAt = new Date(
      Date.now() + this.parseDurationMs(this.refreshExpiration),
    );
    await this.supabase.insertAuthSession({
      user_id: userId,
      refresh_token_hash: this.hashToken(refreshToken),
      user_agent: req?.headers?.['user-agent'] ?? null,
      ip: req?.ips?.[0] ?? req?.socket?.remoteAddress ?? null,
      expires_at: expiresAt.toISOString(),
    });
    return refreshToken;
  }

  private async audit(
    userId: string | null | undefined,
    action: string,
    entityId: string | undefined,
    newValues: unknown,
    req?: Request,
  ) {
    try {
      await this.supabase.insertAuditLogEntry({
        userId: userId ?? null,
        action,
        entityType: 'users',
        entityId: entityId ?? 'unknown',
        newValues: newValues ?? null,
        ipAddress: req?.ips?.[0] ?? req?.socket?.remoteAddress ?? null,
        userAgent: req?.headers?.['user-agent'] ?? null,
      });
    } catch (e) {
      // Audit failures must not break auth flows
    }
  }

  /**
   * Collect every DISTINCT non-deleted account matching the email or any
   * phone representation, or null when both identifiers are free. The same
   * account matching both identifiers is stored once (keyed by user id), so
   * `matched=email+phone` with `distinctUsers=1` means ONE existing account
   * owns both — never two users silently merged. Soft-deleted accounts are
   * excluded: re-registration after deletion is allowed (partial unique
   * indexes also ignore deleted rows).
   */
  private async findDuplicateAccounts(
    email: string,
    phone: string,
  ): Promise<{
    users: Map<string, any>;
    emailConflict: boolean;
    phoneConflict: boolean;
  } | null> {
    // Email and phone lookups are independent — run them in ONE parallel
    // batch instead of two sequential PostgREST rounds. Phone candidate
    // lookups degrade per-candidate; the canonical phone is also protected
    // by the users_active_phone_canonical_key unique index, so a missed
    // candidate still ends in a 23505 → 409 on insert.
    const [emailRows, phoneResults] = await Promise.all([
      this.supabase.findAuthUsersByEmail(email),
      Promise.all(
        this.phoneCandidates(phone).map((candidate) =>
          this.supabase.findAuthUsersByPhone(candidate).catch(() => [] as any[]),
        ),
      ),
    ]);

    const users = new Map<string, any>();
    let emailConflict = false;
    let phoneConflict = false;
    for (const row of emailRows ?? []) {
      if (row && !row.deleted_at) {
        users.set(row.id, row);
        emailConflict = true;
      }
    }
    for (const rows of phoneResults) {
      for (const row of rows ?? []) {
        if (row && !row.deleted_at) {
          users.set(row.id, row);
          phoneConflict = true;
        }
      }
    }
    if (users.size === 0) return null;
    return { users, emailConflict, phoneConflict };
  }

  /**
   * Throws a safe 409 when the identifiers are already registered. The
   * response never reveals WHICH identifier matched.
   */
  private async assertNoDuplicate(
    email: string,
    phone: string,
    role?: string,
  ) {
    const dup = await this.findDuplicateAccounts(email, phone);
    if (!dup) return;
    this.throwDuplicateConflict(dup, role);
  }

  /**
   * Emit the stable 409 contract for a detected duplicate. `matched` and
   * `distinctUsers` are logged server-side only — the client gets one
   * generic message so account existence is not enumerable.
   */
  private throwDuplicateConflict(
    dup: {
      users: Map<string, any>;
      emailConflict: boolean;
      phoneConflict: boolean;
    },
    role: string | undefined,
  ): never {
    const matched = [
      dup.emailConflict ? 'email' : null,
      dup.phoneConflict ? 'phone' : null,
    ]
      .filter(Boolean)
      .join('+');
    const sameAccount =
      dup.users.size === 1 && dup.emailConflict && dup.phoneConflict;
    this.logger.warn(
      `REGISTRATION_CONFLICT role=${role ?? 'unknown'} matched=${matched} ` +
        `distinctUsers=${dup.users.size} sameAccount=${sameAccount}`,
    );
    throw new ConflictException({
      success: false,
      code: 'ACCOUNT_EXISTS',
      message: 'Un compte avec cet email ou ce téléphone existe déjà',
      data: {},
    });
  }

  private async resolveStatusId(
    code: string,
  ): Promise<{ id: number; code: string }> {
    const status = await this.supabase.findStatusByCode(code);
    if (!status) {
      this.logger.error(
        `Configuration error: account status "${code}" missing from statuses table`,
      );
      throw new InternalServerErrorException('Erreur de configuration interne');
    }
    return status;
  }

  /**
   * Provision a user row + profile + session.
   * PostgREST cannot run multi-table transactions, so each step compensates:
   * if the profile insert fails the user row is deleted.
   */
  private async provisionAccount(
    params: {
      email: string;
      phone: string;
      password: string;
      fullName: string;
      firstName?: string;
      lastName?: string;
      role: string;
      statusCode: string;
      locale: string;
      clientTypeCode?: string;
      companyName?: string | null;
      provider?: {
        providerTypeCode: string;
        legalName: string;
        tradeName?: string | null;
        companyName?: string | null;
        legalRepresentativeName?: string | null;
        taxIdentificationNumber?: string | null;
        website?: string | null;
        description?: string | null;
        contactPhone: string;
        contactEmail: string;
        address?: string | null;
        commercialRegisterNo?: string | null;
        patenteNo?: string | null;
        extraInfo?: string | null;
        zones?: string[];
        services?: string[];
      };
    },
    req: Request,
  ): Promise<{
    user: any;
    profile: any;
    refreshToken: string;
    tokens: TokenPair;
  }> {
    const passwordHash = await hashPassword(params.password, this.argon2Opts);
    const [status, ct] = await Promise.all([
      this.resolveStatusId(params.statusCode),
      params.clientTypeCode
        ? this.supabase.findClientTypeByCode(params.clientTypeCode)
        : Promise.resolve(null),
    ]);

    let clientTypeId: number | null = null;
    if (params.clientTypeCode) {
      if (!ct) {
        this.logger.error(
          `Configuration error: client type "${params.clientTypeCode}" missing from client_types table`,
        );
        throw new InternalServerErrorException(
          'Erreur de configuration interne',
        );
      }
      clientTypeId = ct.id;
    }

    let user: any;
    let profile: any = null;
    try {
      user = await this.supabase.insertAuthUser({
        role: params.role,
        email: params.email,
        phone: params.phone,
        password_hash: passwordHash,
        first_name: params.firstName?.trim() || null,
        last_name: params.lastName?.trim() || null,
        locale: params.locale,
        status: status.code,
        status_id: status.id,
        // Every sign-up proves the address first: e-mailed code, or Google.
        email_verified_at: new Date().toISOString(),
      });
    } catch (e: any) {
      // Unique-violation (race between the pre-check and the insert) → 409,
      // not a 500. PostgREST surfaces it as a Postgres error string. Re-run
      // the duplicate lookup so a race loser gets the SAME structured
      // ACCOUNT_EXISTS contract instead of a generic conflict.
      const msg = String(e?.message ?? '');
      if (/duplicate key|23505|unique/i.test(msg)) {
        const dup = await this.findDuplicateAccounts(
          params.email,
          params.phone,
        ).catch(() => null);
        if (dup) {
          this.throwDuplicateConflict(dup, params.role);
        }
        throw new ConflictException({
          success: false,
          code: 'ACCOUNT_EXISTS',
          message: 'Un compte avec cet email ou ce téléphone existe déjà',
          data: {},
        });
      }
      throw e;
    }

    try {
      if (params.role === USER_ROLES.CLIENT) {
        profile = await this.supabase.insertClientProfile({
          user_id: user.id,
          full_name: params.fullName,
          company_name: params.companyName ?? null,
          client_type_id: clientTypeId,
        });
      } else {
        const p = params.provider!;
        // Independent reference lookups — resolve them together instead of
        // paying two sequential PostgREST round trips per registration.
        const [providerType, verification] = await Promise.all([
          this.supabase.findProviderTypeByCode(p.providerTypeCode),
          this.supabase.findVerificationStatusByCode('PENDING'),
        ]);
        if (!providerType || !verification) {
          this.logger.error(
            `Configuration error: provider referential data missing ` +
              `(providerType=${p.providerTypeCode} found=${!!providerType}, ` +
              `verification PENDING found=${!!verification})`,
          );
          throw new InternalServerErrorException(
            'Erreur de configuration interne',
          );
        }
        profile = await this.supabase.insertProviderProfile({
          user_id: user.id,
          provider_type: p.providerTypeCode,
          provider_type_id: providerType.id,
          legal_name: p.legalName,
          trade_name: p.tradeName ?? null,
          company_name: p.companyName ?? null,
          legal_representative_name: p.legalRepresentativeName ?? null,
          tax_identification_number: p.taxIdentificationNumber ?? null,
          website: p.website ?? null,
          description: p.description ?? null,
          contact_phone: p.contactPhone,
          contact_email: p.contactEmail,
          address: [p.address, p.extraInfo].filter(Boolean).join(' | ') || null,
          commercial_register_no: p.commercialRegisterNo ?? null,
          patente_no: p.patenteNo ?? null,
          verification_status: verification.code,
          verification_status_id: verification.id,
        });

        // Provider_services rows and professional_locations are independent
        // writes keyed on the same profile id — run them in one parallel
        // batch instead of two sequential PostgREST rounds. Unknown service
        // codes are skipped inside the services task like unmatched zones;
        // a catalog/insert/RPC failure propagates and rolls the account back.
        const persistServices = async () => {
          if (!profile?.id || !p.services?.length) return;
          const serviceTypes = (await this.supabase.findAllServiceTypes()) as any[];
          const byCode = new Map(
            (serviceTypes ?? []).map((s: any) => [
              String(s?.code ?? '').trim().toLowerCase(),
              s,
            ]),
          );
          const seenTypeIds = new Set<number>();
          const serviceRows: Record<string, any>[] = [];
          for (const raw of p.services) {
            const code = String(raw ?? '').trim().toLowerCase();
            const st = code ? byCode.get(code) : undefined;
            if (!st) {
              this.logger.warn(
                `provider service code "${raw}" unknown — skipped`,
              );
              continue;
            }
            if (seenTypeIds.has(st.id)) continue;
            seenTypeIds.add(st.id);
            serviceRows.push({
              provider_profile_id: profile.id,
              service_type_id: st.id,
            });
          }
          if (serviceRows.length) {
            await this.supabase.insertProviderServices(serviceRows);
          }
        };
        // Link operating zones to professional_locations. Unmatched zone
        // names are skipped inside syncProfessionalLocations; infrastructure
        // failures propagate so the account is rolled back instead of
        // leaving a provider that matching can never reach.
        await Promise.all([
          persistServices(),
          profile?.id && p.zones?.length
            ? this.supabase.syncProfessionalLocations(profile.id, p.zones)
            : Promise.resolve(),
        ]);
      }
    } catch (e) {
      // Compensating rollback: hard-delete the orphaned user row so a retry
      // with the same email/phone is not blocked by the unique constraint.
      try {
        await this.supabase.delete('users', { id: user.id });
      } catch {
        try {
          await this.supabase.updateAuthUserRecord(user.id, {
            deleted_at: new Date().toISOString(),
          });
        } catch {
          // best effort
        }
      }
      throw e;
    }

    this.logger.log(
      `REGISTRATION_PROVISIONED user=${user.id} role=${params.role}`,
    );

    const refreshToken = await this.createSession(user.id, req);
    const { accessToken, expiresIn } = this.signAccessToken(user);

    return {
      user,
      profile,
      refreshToken,
      tokens: { accessToken, refreshToken, expiresIn },
    };
  }

  /**
   * Shared post-registration tail: audit + lifecycle emails + token pair.
   * Welcome ('user.registered') and provider-registration
   * ('provider.registration.received') emails are emitted here at
   * registration time — email OTP verification no longer exists.
   */
  private async finalizeRegistration(
    user: any,
    profile: any,
    tokens: TokenPair,
    req: Request,
    auditAction: string,
    auditValues: Record<string, unknown>,
    providerBusinessName?: string,
  ): Promise<TokenPair & { user: SafeUser }> {
    const safeUser = await this.buildSafeUser(user, profile);
    // Audit is best-effort (audit() swallows its own errors) — run it off
    // the response path so registration does not pay an extra PostgREST
    // round trip before returning tokens.
    void this.audit(user.id, auditAction, user.id, auditValues, req);
    this.eventEmitter.emit('user.registered', {
      userId: user.id,
      email: user.email,
      firstName: user.first_name ?? '',
      role: user.role,
      locale: user.locale ?? 'fr',
    });
    if (providerBusinessName !== undefined) {
      this.eventEmitter.emit('provider.registration.received', {
        userId: user.id,
        email: user.email,
        businessName: providerBusinessName,
        locale: user.locale ?? 'fr',
      });
    }
    return { ...tokens, user: safeUser };
  }

  // ---------- public API ----------

  /** Sign-up step 1: e-mail a 6-digit code, before any account exists. */
  async sendRegisterCode(dto: RegisterCodeDto) {
    const email = this.normalizeEmail(dto.email);
    const phone = this.toCanonicalPhone(dto.phone);
    this.validatePhone(phone);
    this.rejectFakeEmail(email);
    await this.assertNoDuplicate(email, phone);
    const { delivered } = await this.otp.sendOtp(
      {
        recipient: email,
        channel: OtpChannel.EMAIL,
        purpose: OtpPurpose.REGISTRATION,
        language: dto.preferredLanguage,
      },
      { reportDelivery: true },
    );
    if (!delivered) {
      throw new ServiceUnavailableException(
        'Service de messagerie temporairement indisponible',
      );
    }
    return { sent: true };
  }

  /** Sign-up step 2: the code proves the address belongs to the person signing up. */
  private async assertRegisterCode(email: string, code?: string) {
    // The local test accounts (creer-comptes-test.mjs) have no mailbox.
    if (process.env.NODE_ENV !== 'production' && email.endsWith('@trustmove.test')) return;
    if (!code) {
      throw new BadRequestException({
        success: false,
        code: 'EMAIL_CODE_REQUIRED',
        message: "Mettez l'application à jour pour créer un compte.",
      });
    }
    await this.otp.verifyOtp({
      recipient: email,
      code,
      purpose: OtpPurpose.REGISTRATION,
    });
  }

  /** `emailProven`: Google already checked the address, no code needed. */
  async registerClient(dto: RegisterClientDto, req: Request, emailProven = false) {
    const email = this.normalizeEmail(dto.email);
    const phone = this.toCanonicalPhone(dto.phone);
    this.validatePhone(phone);
    this.validatePassword(dto.password);
    this.rejectFakeEmail(email);
    const lang = dto.preferredLanguage ?? 'fr';
    const fullName = `${dto.firstName} ${dto.lastName}`.trim();
    const clientTypeCode = dto.companyName ? 'COMPANY' : 'INDIVIDUAL';

    await this.assertNoDuplicate(email, phone, USER_ROLES.CLIENT);
    if (!emailProven) await this.assertRegisterCode(email, dto.emailCode);

    const { user, profile, tokens } = await this.provisionAccount(
      {
        email,
        phone,
        password: dto.password,
        fullName,
        firstName: dto.firstName,
        lastName: dto.lastName,
        role: USER_ROLES.CLIENT,
        statusCode: 'ACTIVE',
        locale: lang,
        clientTypeCode,
        companyName: dto.companyName ?? null,
      },
      req,
    );

    return this.finalizeRegistration(
      user,
      profile,
      tokens,
      req,
      'CREATE_CLIENT_ACCOUNT',
      { email, lang },
    );
  }

  async registerProvider(dto: RegisterProviderDto, req: Request, emailProven = false) {
    const email = this.normalizeEmail(dto.email);
    const phone = this.toCanonicalPhone(dto.phone);
    this.validatePhone(phone);
    this.validatePassword(dto.password);
    this.rejectFakeEmail(email);
    const fullName = `${dto.firstName} ${dto.lastName}`.trim();
    const extraInfo =
      [
        dto.services?.length ? `Services: ${dto.services.join(', ')}` : null,
        dto.zones?.length ? `Zones: ${dto.zones.join(', ')}` : null,
      ]
        .filter(Boolean)
        .join(' | ') || null;

    await this.assertNoDuplicate(email, phone, dto.providerType);

    // Company name is mandatory for new TRANSITAIRE registrations. Accept the
    // dedicated `companyName` and fall back to the legacy `businessName` so
    // existing clients keep working; reject only when neither is present.
    const companyName = dto.companyName?.trim() || dto.businessName?.trim() || '';
    if (!companyName) {
      throw new BadRequestException(
        "Le nom de l'entreprise est requis pour un compte TRANSITAIRE",
      );
    }
    if (!emailProven) await this.assertRegisterCode(email, dto.emailCode);

    // The account itself is ACTIVE so the professional can sign in, complete
    // their profile and upload documents. Approval is driven exclusively by
    // provider_profiles.verification_status (PENDING until an admin decides).
    const { user, profile, tokens } = await this.provisionAccount(
      {
        email,
        phone,
        password: dto.password,
        fullName,
        firstName: dto.firstName,
        lastName: dto.lastName,
        role: dto.providerType,
        statusCode: 'ACTIVE',
        locale: dto.preferredLanguage,
        provider: {
          providerTypeCode: dto.providerType,
          legalName: dto.businessName ?? companyName,
          tradeName: dto.businessName ?? null,
          companyName,
          legalRepresentativeName: dto.legalRepresentativeName ?? null,
          taxIdentificationNumber: dto.taxIdentificationNumber ?? null,
          website: dto.website ?? null,
          description: dto.description ?? null,
          contactPhone: phone,
          contactEmail: email,
          address: dto.address ?? null,
          commercialRegisterNo: dto.registrationNumber ?? null,
          patenteNo: dto.patenteNumber ?? null,
          extraInfo,
          zones: dto.zones,
          services: dto.services,
        },
      },
      req,
    );

    return this.finalizeRegistration(
      user,
      profile,
      tokens,
      req,
      'CREATE_PROVIDER_ACCOUNT',
      { email, providerType: dto.providerType },
      companyName,
    );
  }

  async login(dto: LoginDto, req: Request) {
    const raw = (dto.identifier ?? '').trim();
    if (!raw) {
      throw new BadRequestException('Identifiant requis');
    }
    if (!dto.password) {
      throw new BadRequestException('Mot de passe requis');
    }

    const isEmail = raw.includes('@');
    let user = isEmail
      ? await this.findUserByEmailIdentifier(this.normalizeEmail(raw))
      : await this.findUserByPhoneIdentifier(raw);

    if (!user || user.deleted_at) {
      // Never reveal whether the email/phone exists: same generic error for
      // unknown identifier, ambiguous phone, and soft-deleted accounts.
      // Burn an equivalent argon2 verification so response timing does not
      // disclose account existence.
      await verifyPassword(DUMMY_PASSWORD_HASH, dto.password);
      throw new UnauthorizedException('Identifiants invalides');
    }

    if (this.isLocked(user)) {
      // Structured code lets clients render a precise "try again later"
      // message instead of a generic forbidden error.
      throw new ForbiddenException({
        success: false,
        code: 'ACCOUNT_LOCKED',
        message:
          'Compte temporairement verrouillé suite à trop de tentatives échouées. Réessayez plus tard.',
      });
    }

    const valid = await verifyPassword(user.password_hash, dto.password);
    if (!valid) {
      const attempts = (user.failed_logins ?? 0) + 1;
      const update: Record<string, any> = { failed_logins: attempts };
      if (attempts >= MAX_FAILED_ATTEMPTS) {
        update.locked_until = new Date(
          Date.now() + LOCKOUT_WINDOW_MS,
        ).toISOString();
      }
      // Counter update and audit are independent — run them concurrently
      // instead of paying two sequential PostgREST round trips on every
      // failed login (the dominant cost on the 401 path).
      await Promise.all([
        this.supabase.updateAuthUserRecord(user.id, update),
        this.audit(user.id, 'LOGIN_FAILED', user.id, { attempts }, req),
      ]);
      throw new UnauthorizedException('Identifiants invalides');
    }

    if (user.status !== 'ACTIVE') {
      const reasons: Record<string, string> = {
        PENDING_VERIFICATION: 'ACCOUNT_PENDING_VERIFICATION',
        SUSPENDED: 'ACCOUNT_SUSPENDED',
        DISABLED: 'ACCOUNT_DISABLED',
      };
      const code = reasons[user.status] ?? 'ACCOUNT_INACTIVE';
      const messages: Record<string, string> = {
        ACCOUNT_PENDING_VERIFICATION: 'Compte en attente de vérification',
        ACCOUNT_SUSPENDED: 'Compte suspendu',
        ACCOUNT_DISABLED: 'Compte désactivé',
        ACCOUNT_INACTIVE: 'Compte inactif',
      };
      throw new ForbiddenException({
        success: false,
        code,
        message: messages[code],
      });
    }

    return this.openSession(user, req);
  }

  /** Session, tokens, audit and « new sign-in » notice, shared by password and Google sign-in. */
  private async openSession(found: any, req: Request) {
    let user = found;
    // Resolve the client IP for the security email. The geolocation lookup
    // itself is performed by the `login.new` listener so it never blocks the
    // login response (see EmailEventService.handleNewLogin).
    const clientIp = this.geolocation.getClientIp(req);

    user = { ...user, failed_logins: 0, locked_until: null };

    // Session creation, counter reset, safe-user profile lookup and audit
    // are independent — run them in one parallel batch instead of three
    // sequential PostgREST round trips.
    const [refreshToken, safeUser] = await Promise.all([
      this.createSession(user.id, req),
      this.buildSafeUser(user),
      this.supabase.updateAuthUserRecord(user.id, {
        failed_logins: 0,
        locked_until: null,
        last_login_at: new Date().toISOString(),
      }),
      this.audit(user.id, 'LOGIN_SUCCESS', user.id, {}, req),
    ]);
    const { accessToken, expiresIn } = this.signAccessToken(user);

    const userAgent = req?.headers?.['user-agent'] ?? '';
    const deviceInfo = parseUserAgent(userAgent);
    const formattedDevice = formatDeviceForEmail(deviceInfo);

    // Emit new login event for notification. Location resolution is deferred to
    // the listener so the login response is not blocked on a third-party API.
    this.eventEmitter.emit('login.new', {
      userId: user.id,
      email: user.email,
      clientIp,
      device: formattedDevice,
      timestamp: new Date().toISOString(),
      locale: user.locale ?? 'fr',
    });

    return {
      accessToken,
      refreshToken,
      expiresIn,
      user: safeUser,
    };
  }

  /**
   * « Continuer avec Google » (mobile app only). A known e-mail signs in; an
   * unknown one gets `needsProfile` until the app sends role and phone, which
   * Google does not give.
   */
  async googleLogin(dto: GoogleLoginDto, req: Request) {
    const google = await verifyGoogleIdToken(dto.idToken);
    if (!google) {
      throw new UnauthorizedException('Connexion Google refusée');
    }

    const user = await this.findUserByEmailIdentifier(google.email);
    if (user) {
      const publicRole = [USER_ROLES.CLIENT, USER_ROLES.TRANSITAIRE].includes(user.role);
      // Administrators keep password sign-in on the admin site.
      if (user.deleted_at || !publicRole) {
        throw new UnauthorizedException('Connexion Google refusée');
      }
      if (this.isLocked(user) || user.status !== 'ACTIVE') {
        throw new ForbiddenException('Compte inactif ou verrouillé');
      }
      if (!user.email_verified_at) {
        // Sign-up does not prove the address: whoever typed it first may not
        // own it. The owner is here now, so the old password and sessions go.
        await this.supabase.updateAuthUserRecord(user.id, {
          password_hash: await hashPassword(this.randomPassword(), this.argon2Opts),
          email_verified_at: new Date().toISOString(),
        });
        await this.supabase.revokeAllAuthSessions(user.id);
      }
      return this.openSession(user, req);
    }

    const firstName = (dto.firstName ?? google.firstName).trim();
    const lastName = (dto.lastName ?? google.lastName).trim();
    if (!dto.role || !dto.phone || !firstName || !lastName) {
      return { needsProfile: true as const, email: google.email, firstName, lastName };
    }

    const base = {
      email: google.email,
      phone: dto.phone,
      password: this.randomPassword(),
      firstName,
      lastName,
      preferredLanguage: dto.preferredLanguage ?? 'fr',
    };
    // Same defaults as the app's e-mail sign-up.
    const created =
      dto.role === USER_ROLES.CLIENT
        ? await this.registerClient(base as RegisterClientDto, req, true)
        : await this.registerProvider(
            {
              ...base,
              providerType: USER_ROLES.TRANSITAIRE,
              businessName: `${firstName} ${lastName}`,
              services: ['customs'],
              zones: ['rades', 'sousse'],
            } as unknown as RegisterProviderDto,
            req,
            true,
          );
    return created;
  }

  private randomPassword(): string {
    return `Aa1${randomBytes(24).toString('hex')}`;
  }

  async refresh(
    dto: RefreshDto,
    req: Request,
  ): Promise<TokenPair & { user: SafeUser }> {
    const refreshToken = dto.refreshToken;
    if (!refreshToken) {
      // Missing credentials = unauthenticated, consistent with the
      // invalid/expired cases below (401, not 400).
      this.logger.warn('Token refresh rejected: no refresh token supplied');
      throw new UnauthorizedException('refreshToken requis');
    }

    const session = await this.supabase.findAuthSessionByTokenHash(
      this.hashToken(refreshToken),
    );
    if (!session || session.revoked_at) {
      this.logger.warn('Token refresh rejected: unknown or revoked session');
      throw new UnauthorizedException(
        'Jeton de rafraîchissement invalide ou expiré',
      );
    }
    if (new Date(session.expires_at).getTime() <= Date.now()) {
      this.logger.warn('Token refresh rejected: session expired');
      throw new UnauthorizedException('Jeton de rafraîchissement expiré');
    }

    // User lookup and revocation both depend only on the session; run in
    // parallel. Revocation must complete before a new session is created
    // (token rotation), which is enforced by awaiting both before createSession.
    const [user] = await Promise.all([
      this.supabase.findAuthUserById(session.user_id),
      this.supabase.revokeAuthSession(session.id),
    ]);
    if (!user || user.deleted_at) {
      throw new UnauthorizedException('Utilisateur introuvable');
    }
    if (user.status !== 'ACTIVE' || this.isLocked(user)) {
      throw new ForbiddenException('Compte inactif');
    }
    const [newRefreshToken, safeUser] = await Promise.all([
      this.createSession(user.id, req),
      this.buildSafeUser(user),
      this.audit(user.id, 'TOKEN_REFRESHED', user.id, {}, req),
    ]);
    const { accessToken, expiresIn } = this.signAccessToken(user);

    return {
      accessToken,
      refreshToken: newRefreshToken,
      expiresIn,
      user: safeUser,
    };
  }

  async logoutByRefreshToken(
    refreshToken: string,
    req?: Request,
  ): Promise<void> {
    if (!refreshToken) {
      throw new BadRequestException('refreshToken requis');
    }

    const tokenHash = this.hashToken(refreshToken);
    const session = await this.supabase.findAuthSessionByTokenHash(tokenHash);

    if (!session) {
      throw new UnauthorizedException('Jeton de rafraîchissement invalide');
    }

    if (session.revoked_at) {
      throw new UnauthorizedException('Session déjà révoquée');
    }

    if (new Date(session.expires_at).getTime() <= Date.now()) {
      throw new UnauthorizedException('Jeton de rafraîchissement expiré');
    }

    // User lookup and session revocation are independent once the session
    // row is known — run them in one parallel batch. Revocation is still
    // awaited before returning, so success is never reported before the
    // session is actually dead; a deleted/missing user still gets its
    // session revoked (fail-safe) before the 401 is thrown.
    const [user] = await Promise.all([
      this.supabase.findAuthUserById(session.user_id),
      this.supabase.revokeAuthSession(session.id),
    ]);
    if (!user || user.deleted_at) {
      throw new UnauthorizedException('Utilisateur introuvable');
    }

    // Audit logging is best-effort (audit() never throws) — keep it off the
    // critical path so logout latency is just the revocation round trip.
    void this.audit(user.id, 'LOGOUT', user.id, {}, req);
  }

  async forgotPassword(dto: ForgotPasswordDto, req: Request) {
    const raw = dto.identifier.trim();
    const isEmail = raw.includes('@');
    const normalized = isEmail
      ? this.normalizeEmail(raw)
      : this.normalizePhone(raw);

    const user = isEmail
      ? await this.findUserByEmailIdentifier(normalized)
      : await this.findUserByPhoneIdentifier(raw);

    let resetToken: string | undefined;
    if (user && !user.deleted_at && user.status !== 'DISABLED') {
      // Emit password reset requested event for OTP-based flow
      this.eventEmitter.emit('password.reset.requested', {
        userId: user.id,
        email: user.email,
        locale: user.locale ?? 'fr',
      });

      // In non-production, also generate a reset token for testing
      if (this.config.get<string>('app.nodeEnv') !== 'production') {
        resetToken = jwt.sign(
          { sub: user.id, purpose: 'password_reset' },
          this.resetSecret,
          {
            expiresIn: this.config.get<string>(
              'auth.resetTokenExpiration',
              '15m',
            ),
          } as any,
        );
      }
    }

    await this.audit(
      user?.id ?? null,
      'PASSWORD_RESET_REQUESTED',
      user?.id ?? 'unknown',
      {},
      req,
    );

    const response: Record<string, unknown> = {
      message:
        'Si ce compte existe, une instruction de réinitialisation a été envoyée.',
    };
    if (resetToken && this.config.get<string>('app.nodeEnv') !== 'production') {
      response.resetToken = resetToken;
    }
    return response;
  }

  async resetPassword(dto: ResetPasswordDto, req: Request) {
    this.validatePassword(dto.newPassword);

    const token = dto.accessToken ?? dto.token;
    if (!token) {
      throw new BadRequestException('Jeton de récupération requis');
    }

    let payload: any;
    try {
      payload = jwt.verify(token, this.resetSecret);
    } catch {
      throw new ForbiddenException('Jeton de récupération invalide ou expiré');
    }
    if (payload?.purpose !== 'password_reset' || !payload?.sub) {
      throw new ForbiddenException('Jeton de récupération invalide');
    }

    const user = await this.supabase.findAuthUserById(payload.sub);
    if (!user || user.deleted_at || user.status === 'DISABLED') {
      throw new ForbiddenException('Compte désactivé');
    }

    const passwordHash = await hashPassword(dto.newPassword, this.argon2Opts);
    await this.supabase.updateAuthUserRecord(user.id, {
      password_hash: passwordHash,
      failed_logins: 0,
      locked_until: null,
    });

    // Revoke all sessions so the user must log in fresh
    await this.supabase.revokeAllAuthSessions(user.id);

    await this.audit(user.id, 'PASSWORD_RESET_COMPLETED', user.id, {}, req);

    // Emit password changed event
    this.eventEmitter.emit('password.changed', {
      userId: user.id,
      email: user.email,
      locale: user.locale ?? 'fr',
    });

    return {
      message:
        'Mot de passe réinitialisé avec succès. Veuillez vous reconnecter.',
    };
  }

  async me(userId: string): Promise<SafeUser> {
    const user = await this.supabase.findAuthUserById(userId);
    if (!user || user.deleted_at) {
      throw new NotFoundException('Utilisateur introuvable');
    }
    return this.buildSafeUser(user);
  }
}
