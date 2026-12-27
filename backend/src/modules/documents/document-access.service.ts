import { Injectable } from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service.js';
import { ADMIN_ROLES, USER_ROLES } from '../../common/auth/roles.js';

/**
 * Row-level authorization for the four document tables
 * (request/provider/offer/user_documents).
 *
 * Extracted from DocumentsService: access rules are a distinct
 * responsibility from file validation, storage and metadata CRUD, and
 * centralizing them keeps the ~6 call sites (upload, read, download,
 * delete, list-by-context, verify) consistent and independently testable.
 *
 * All methods are pure predicates — callers keep ownership of the
 * ForbiddenException and its message so each endpoint preserves its
 * existing error contract.
 */
@Injectable()
export class DocumentAccessService {
  constructor(private supabase: SupabaseService) {}

  isAdmin(userRole?: string): boolean {
    return ADMIN_ROLES.includes(userRole ?? '');
  }

  /** Thin wrapper over the is_organization_member RPC. */
  async isOrgMember(
    userId: string,
    organizationId: string | null | undefined,
  ): Promise<boolean> {
    const isMember = await this.supabase.rpc('is_organization_member', {
      p_user_id: userId,
      p_organization_id: organizationId,
    });
    return !!isMember;
  }

  /**
   * May the user attach documents to this request? Owner (client), admin,
   * or the provider whose offer was selected on the request.
   */
  async canAttachToRequest(
    request: any,
    userId: string,
    userRole?: string,
  ): Promise<boolean> {
    if (this.isAdmin(userRole)) return true;
    if (request.client_id === userId) return true;
    if (userRole === USER_ROLES.TRANSITAIRE && request.selected_offer_id) {
      const offer = await this.supabase.findOfferRecordById(
        request.selected_offer_id,
      );
      const profileId =
        await this.supabase.findProviderProfileIdByUserId(userId);
      return !!(offer && profileId && offer.provider_profile_id === profileId);
    }
    return false;
  }

  /**
   * Is the user the provider whose offer was selected on this request?
   * Used for read access to request-scoped documents.
   */
  async isSelectedProviderOnRequest(
    request: any,
    userId: string,
    userRole?: string,
  ): Promise<boolean> {
    if (!request?.selected_offer_id || userRole !== USER_ROLES.TRANSITAIRE) {
      return false;
    }
    const offer = await this.supabase.findOfferRecordById(
      request.selected_offer_id,
    );
    if (!offer) return false;
    const profileId = await this.supabase.findProviderProfileIdByUserId(userId);
    return !!profileId && offer.provider_profile_id === profileId;
  }

  async isApprovedProviderOnOpenRequest(
    request: any,
    userId: string,
    userRole?: string,
  ): Promise<boolean> {
    if (userRole !== USER_ROLES.TRANSITAIRE || !request || request.deleted_at) {
      return false;
    }
    if (request.selected_offer_id) return false;
    if (!['new', 'pending_offers', 'has_offers'].includes(request.status)) {
      return false;
    }
    const profile = await this.supabase.findProviderProfileByUserId(userId);
    return profile?.verification_status === 'APPROVED';
  }

  /**
   * May the user read a request_documents row? Uploader, request owner,
   * the selected provider, or an approved provider while the request is
   * still open (the invoice is needed to prepare an offer). Admins are handled by callers' early return.
   */
  async canAccessRequestDocument(
    doc: any,
    request: any,
    userId: string,
    userRole?: string,
  ): Promise<boolean> {
    if (doc.uploaded_by === userId) return true;
    if (request && !request.deleted_at && request.client_id === userId) {
      return true;
    }
    if (await this.isApprovedProviderOnOpenRequest(request, userId, userRole)) {
      return true;
    }
    return this.isSelectedProviderOnRequest(request, userId, userRole);
  }

  /**
   * Offer party check shared by upload, list and per-document access:
   * admin, the offering provider, or the request owner.
   *
   * `providerAnyRole` preserves a historical difference: upload/list paths
   * only credit the provider profile when the caller's role is TRANSITAIRE,
   * while per-document read/delete historically matched the profile id for
   * any role. Both behaviors are kept via this flag — do not "unify" them
   * without a deliberate authorization review.
   */
  async isOfferParty(
    offer: any,
    userId: string,
    userRole?: string,
    opts: { providerAnyRole?: boolean } = {},
  ): Promise<boolean> {
    if (this.isAdmin(userRole)) return true;
    if (opts.providerAnyRole || userRole === USER_ROLES.TRANSITAIRE) {
      const profileId =
        await this.supabase.findProviderProfileIdByUserId(userId);
      if (offer.provider_profile_id === profileId) return true;
    }
    const request = await this.supabase.findRequestById(offer.request_id);
    return request?.client_id === userId;
  }

  /**
   * Provider profile access: profile owner, admin, or — for professionals —
   * a member of the profile's organization.
   */
  async canAccessProviderProfile(
    profile: any,
    userId: string,
    userRole?: string,
  ): Promise<boolean> {
    if (profile?.user_id === userId) return true;
    if (this.isAdmin(userRole)) return true;
    if (userRole === USER_ROLES.TRANSITAIRE) {
      return this.isOrgMember(userId, profile?.organization_id);
    }
    return false;
  }
}
