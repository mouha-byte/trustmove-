import { ApiProperty } from '@nestjs/swagger';

export class DashboardStatsResponse {
  @ApiProperty()
  totalRequests: number;

  @ApiProperty()
  newRequests: number;

  @ApiProperty()
  waitingForOffers: number;

  @ApiProperty()
  withOffers: number;

  @ApiProperty()
  selectedOffers: number;

  @ApiProperty()
  inExecution: number;

  @ApiProperty()
  completedRequests: number;

  @ApiProperty()
  currentStage: number;

  @ApiProperty()
  totalStages: number;

  @ApiProperty()
  unreadNotifications: number;

  @ApiProperty({ type: 'array' })
  recentActivity: any[];

  @ApiProperty({ type: 'array' })
  relatedDocuments: any[];

  @ApiProperty()
  serverTimestamp: Date;
}
