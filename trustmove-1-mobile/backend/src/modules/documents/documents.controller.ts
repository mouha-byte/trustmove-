import {
  Controller,
  Post,
  Get,
  Param,
  Patch,
  Delete,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  Body,
  Query,
  HttpCode,
  Logger,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import {
  ApiTags,
  ApiOperation,
  ApiConsumes,
  ApiBody,
  ApiResponse,
  ApiBearerAuth,
  ApiQuery,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { ActiveAccountGuard } from '../../common/guards/active-account.guard.js';
import { Permissions } from '../../common/decorators/permissions.decorator.js';
import { GetUser } from '../../common/decorators/get-user.decorator.js';
import { DocumentsService } from './documents.service.js';
import { maxUploadFileSizeBytes } from './upload-limits.js';
import {
  DocumentUploadDto,
  DocumentVerificationDto,
  DocumentListQueryDto,
  DocumentContextType,
} from './dto/upload-dto.js';

@ApiTags('Documents')
@Controller('documents')
@UseGuards(JwtAuthGuard, ActiveAccountGuard)
@UseInterceptors(
  FileInterceptor('file', {
    storage: memoryStorage(),
    limits: { fileSize: maxUploadFileSizeBytes() },
  }),
)
export class DocumentsController {
  private readonly logger = new Logger(DocumentsController.name);

  constructor(private documents: DocumentsService) {}

  @Post('upload')
  @Permissions('professional:documents:submit', 'transits:create')
  @ApiOperation({
    summary: 'Upload a document',
    description: 'Uploads to private Supabase Storage after compression. Supports multiple business contexts.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: DocumentUploadDto, required: true })
  @ApiResponse({ status: 201, description: 'Document uploaded' })
  @ApiResponse({ status: 400, description: 'Validation error' })
  @ApiResponse({ status: 413, description: 'File too large' })
  async upload(
    @UploadedFile() file: Express.Multer.File,
    @Body() dto: DocumentUploadDto,
    @GetUser() user: any,
  ) {
    // Build context object from DTO
    const context = this.buildContext(dto);

    try {
      return await this.documents.uploadDocument({
        file,
        category: dto.category,
        userId: user.id,
        userRole: user.role,
        context,
      });
    } catch (err) {
      // Surface the exact rejection reason in logs (4xx are not logged by
      // Nest's exception layer). Never log file contents, tokens or PII.
      if (err instanceof BadRequestException) {
        this.logger.warn(
          `Document upload rejected (400): user=${user.id} role=${user.role} ` +
            `context=${context.type} category=${dto.category} ` +
            `hasFile=${!!file} fileSize=${file?.size ?? 0} mime=${file?.mimetype ?? 'none'} ` +
            `reason=${err.message}`,
        );
      }
      throw err;
    }
  }

  private buildContext(dto: DocumentUploadDto) {
    const contextType = dto.context ?? DocumentContextType.INDEPENDENT;

    // Backward compatibility: older mobile clients send the flat ids
    // (requestId / offerId / providerProfileId) without an explicit `context`.
    // Infer the context from whichever id is present.
    if (contextType === DocumentContextType.INDEPENDENT) {
      if (dto.requestId) {
        return {
          type: 'request',
          requestId: dto.requestId,
          requestType: dto.requestType,
        } as const;
      }
      if (dto.offerId) {
        return { type: 'offer', offerId: dto.offerId } as const;
      }
      if (dto.providerProfileId) {
        return {
          type: 'provider',
          providerProfileId: dto.providerProfileId,
        } as const;
      }
      return { type: 'independent' } as const;
    }

    switch (contextType) {
      case DocumentContextType.REQUEST:
        if (!dto.requestId) {
          throw new BadRequestException(
            'requestId est requis pour le contexte request',
          );
        }
        return { type: 'request', requestId: dto.requestId, requestType: dto.requestType } as const;

      case DocumentContextType.PROVIDER:
        // providerProfileId is optional: when absent the service resolves the
        // authenticated user's own provider profile server-side. A supplied id
        // is still ownership-checked in DocumentsService.resolveProviderProfile.
        return {
          type: 'provider',
          providerProfileId: dto.providerProfileId,
        } as const;

      case DocumentContextType.OFFER:
        if (!dto.offerId) {
          throw new BadRequestException(
            'offerId est requis pour le contexte offer',
          );
        }
        return { type: 'offer', offerId: dto.offerId } as const;

      case DocumentContextType.EXECUTION:
        if (!dto.executionFileId) {
          throw new BadRequestException(
            'executionFileId est requis pour le contexte execution',
          );
        }
        return { type: 'execution', executionFileId: dto.executionFileId } as const;

      default:
        return { type: 'independent' } as const;
    }
  }

  @Get()
  @Permissions(
    'transits:read:own',
    'transits:read:compatible',
    'transits:read:all',
    'professional:documents:read',
  )
  @ApiOperation({ summary: 'List documents with optional filtering by context' })
  @ApiBearerAuth('access-token')
  @ApiQuery({ name: 'context', enum: DocumentContextType, required: false })
  @ApiQuery({ name: 'requestId', type: String, required: false })
  @ApiQuery({ name: 'providerProfileId', type: String, required: false })
  @ApiQuery({ name: 'offerId', type: String, required: false })
  @ApiQuery({ name: 'executionFileId', type: String, required: false })
  @ApiQuery({ name: 'category', type: String, required: false })
  @ApiQuery({ name: 'verificationStatus', type: String, required: false })
  @ApiResponse({ status: 200, description: 'Documents list' })
  async list(@Query() query: DocumentListQueryDto, @GetUser() user: any) {
    const contextType = query.context ?? DocumentContextType.INDEPENDENT;

    switch (contextType) {
      case DocumentContextType.REQUEST:
        if (!query.requestId) {
          throw new BadRequestException(
            'requestId est requis pour le contexte request',
          );
        }
        return this.documents.findByRequest(
          'TRANSIT',
          query.requestId,
          user.id,
          user.role,
        );

      case DocumentContextType.PROVIDER:
        // providerProfileId is optional: the service resolves the
        // authenticated user's own provider profile when it is absent.
        return this.documents.findByProvider(
          query.providerProfileId,
          user.id,
          user.role,
        );

      case DocumentContextType.OFFER:
        if (!query.offerId) {
          throw new BadRequestException(
            'offerId est requis pour le contexte offer',
          );
        }
        return this.documents.findByOffer(query.offerId, user.id, user.role);

      case DocumentContextType.EXECUTION:
        if (!query.executionFileId) {
          throw new BadRequestException(
            'executionFileId est requis pour le contexte execution',
          );
        }
        return this.documents.findByExecutionFile(query.executionFileId, user.id, user.role);

      case DocumentContextType.INDEPENDENT:
      default:
        // Pre-request staged documents (user_documents) owned by the caller.
        return this.documents.findIndependent(user.id);
    }
  }

  @Get(':id')
  @Permissions(
    'transits:read:own',
    'transits:read:compatible',
    'transits:read:all',
    'professional:documents:read',
  )
  @ApiOperation({ summary: 'Get document metadata' })
  @ApiBearerAuth('access-token')
  @ApiResponse({ status: 200, description: 'Document metadata' })
  async findOne(@Param('id') id: string, @GetUser() user: any) {
    return this.documents.findOne(id, user.id, user.role);
  }

  @Get(':id/download')
  @Permissions(
    'transits:read:own',
    'transits:read:compatible',
    'transits:read:all',
    'professional:documents:read',
  )
  @ApiOperation({ summary: 'Get a signed download URL (valid 5 minutes)' })
  @ApiBearerAuth('access-token')
  @ApiResponse({ status: 200, description: 'Signed URL' })
  async download(@Param('id') id: string, @GetUser() user: any) {
    return this.documents.download(id, user.id, user.role);
  }

  @Patch(':id/verify')
  @Permissions('admin:documents:verify')
  @ApiOperation({ summary: 'Verify a provider document (admin only)' })
  @ApiBearerAuth('access-token')
  @ApiResponse({ status: 200, description: 'Document verified' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  async verify(
    @Param('id') id: string,
    @Body() dto: DocumentVerificationDto,
    @GetUser() user: any,
  ) {
    return this.documents.verifyDocument(
      id,
      dto.status,
      dto.reason ?? null,
      user.id,
      user.role,
    );
  }

  @Get('verification/pending')
  @Permissions('admin:documents:verify')
  @ApiOperation({ summary: 'Get pending verification documents (admin only)' })
  @ApiBearerAuth('access-token')
  @ApiQuery({ name: 'providerProfileId', type: String, required: false })
  @ApiResponse({ status: 200, description: 'Pending documents list' })
  async getPendingVerification(
    @Query('providerProfileId') providerProfileId: string | undefined,
    @GetUser() user: any,
  ) {
    return this.documents.getPendingVerificationDocuments(providerProfileId);
  }

  @Delete(':id')
  @Permissions('professional:documents:submit')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a document' })
  @ApiBearerAuth('access-token')
  @ApiResponse({ status: 204, description: 'Document deleted' })
  async remove(@Param('id') id: string, @GetUser() user: any) {
    await this.documents.remove(id, user.id, user.role);
  }
}