import { Injectable, Optional } from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service.js';
import {
  AppCacheService,
  APP_CACHE_TTL,
} from '../../database/app-cache.service.js';
import { DashboardStatsResponse } from './dto/dashboard.dto.js';

@Injectable()
export class DashboardService {
  constructor(
    private supabase: SupabaseService,
    // Optional: unit tests construct the service without the Redis module.
    @Optional() private appCache?: AppCacheService,
  ) {}

  /**
   * Aggregates ~6 queries per call; cached per user for
   * APP_CACHE_TTL.dashboard seconds. The key is scoped to the authenticated
   * client id so one user can never read another's stats. serverTimestamp
   * stays fresh on every response (it is not part of the cached payload).
   */
  async getClientDashboard(clientId: string): Promise<DashboardStatsResponse> {
    const stats = this.appCache?.isAvailable()
      ? await this.appCache.getOrSet(
          this.appCache.dashboardKey(clientId),
          APP_CACHE_TTL.dashboard,
          () => this.getClientDashboardUncached(clientId),
        )
      : await this.getClientDashboardUncached(clientId);
    return { ...stats, serverTimestamp: new Date() };
  }

  private async getClientDashboardUncached(
    clientId: string,
  ): Promise<DashboardStatsResponse> {
    const [requestsResult, unreadNotifications, documentsResult] =
      await Promise.all([
        this.supabase.findRequests({
          filter: { client_id: clientId, deleted_at: null },
          orderBy: [{ column: 'created_at', ascending: false }],
          pageSize: 50,
        }),
        this.supabase.countUnreadNotificationsForUser(clientId),
        this.supabase.findMany<any>('request_documents', {
          filter: { uploaded_by: clientId },
          orderBy: [{ column: 'created_at', ascending: false }],
          pageSize: 10,
        }),
      ]);

    const requests = requestsResult.data;
    const documents = documentsResult.data;
    const requestIds = requests.map((r: any) => r.id);

    // Requests-dependent lookups are batched together and scoped to this
    // client's requests (execution_files is filtered in the DB, not in JS).
    let offers: any[] = [];
    let clientFiles: any[] = [];
    if (requestIds.length) {
      const [offersResult, filesResult] = await Promise.all([
        this.supabase.findMany<any>('offers', {
          filter: { request_id: requestIds },
          pageSize: 500,
        }),
        this.supabase.findExecutionFiles({
          filter: { request_id: requestIds },
          orderBy: [{ column: 'created_at', ascending: false }],
          pageSize: 200,
        }),
      ]);
      offers = offersResult.data;
      clientFiles = filesResult.data ?? [];
    }

    // Batch-load stages for every client file in a single query instead of
    // one query per file (N+1). Grouped by file, ordered by sequence.
    const stagesByFile = new Map<string, any[]>();
    const fileIds = clientFiles.map((f: any) => f.id);
    if (fileIds.length) {
      const stagesResult = await this.supabase.findMany<any>(
        'execution_stages',
        {
          filter: { execution_file_id: fileIds },
          orderBy: [{ column: 'sequence_number', ascending: true }],
          pageSize: 2000,
        },
      );
      for (const s of stagesResult.data ?? []) {
        const arr = stagesByFile.get(s.execution_file_id) ?? [];
        arr.push(s);
        stagesByFile.set(s.execution_file_id, arr);
      }
    }

    const totalRequests = requests.length;
    const newRequests = requests.filter(
      (r: any) => r.status === 'pending_offers',
    ).length;
    const waitingForOffers = requests.filter(
      (r: any) => r.status === 'pending_offers' || r.status === 'has_offers',
    ).length;

    const withOffers = offers.filter((o: any) => o.status === 'pending').length;
    const selectedOffers = offers.filter(
      (o: any) => o.status === 'selected',
    ).length;

    const inExecution = clientFiles.filter(
      (f: any) => f.status === 'in_progress' || f.status === 'suspended',
    ).length;
    const completedRequests = clientFiles.filter(
      (f: any) => f.status === 'completed',
    ).length;

    // Current stage = lowest incomplete sequence across the client's files
    let currentStage = 1;
    let found = false;
    for (const f of clientFiles) {
      const stages = stagesByFile.get(f.id) ?? [];
      const next = stages.find((s: any) => s.status !== 'completed');
      if (next && (!found || next.sequence_number < currentStage)) {
        currentStage = next.sequence_number;
        found = true;
      }
    }

    const recentActivity = requests.slice(0, 10).map((r: any) => ({
      id: r.id,
      reference: r.reference_number,
      status: r.status,
      step: r.metadata?.workflow_step ?? null,
      createdAt: r.created_at,
      commercialValue: r.commercial_value,
    }));

    return {
      totalRequests,
      newRequests,
      waitingForOffers,
      withOffers,
      selectedOffers,
      inExecution,
      completedRequests,
      currentStage,
      totalStages: 11,
      unreadNotifications,
      recentActivity,
      relatedDocuments: documents.map((d: any) => ({
        id: d.id,
        originalName: d.file_name,
        category: d.description,
        createdAt: d.created_at,
      })),
      serverTimestamp: new Date(),
    };
  }
}
