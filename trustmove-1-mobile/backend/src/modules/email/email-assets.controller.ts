import {
  Controller,
  Get,
  Header,
  NotFoundException,
  Res,
} from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../../common/guards/jwt-auth.guard.js';
import { loadEmailLogo, EMAIL_LOGO_CONTENT_TYPE } from './email-logo.js';

/**
 * Public, unauthenticated asset endpoint for the email logo.
 *
 * Email clients (Gmail/Outlook/Apple Mail) cannot resolve CID attachments
 * reliably through Brevo, so transactional emails reference the logo by its
 * absolute HTTPS URL: `${PUBLIC_API_URL}/api/assets/logo.jpeg`.
 *
 * Only this exact asset is served — no filesystem browsing. The file is
 * loaded once and cached by loadEmailLogo(); it ships inside the NestJS
 * build output (dist/assets) via the nest-cli `assets` compiler option.
 *
 * Uses @Res() directly because the global TransformInterceptor would
 * otherwise JSON-encode the binary body.
 */
@ApiTags('Public Assets')
@Controller('assets')
@Public()
export class EmailAssetsController {
  @Get('logo.jpeg')
  @ApiOperation({ summary: 'TrustMove email logo (public)' })
  logo(@Res() res: Response) {
    const logo = loadEmailLogo();
    if (!logo) {
      throw new NotFoundException();
    }
    res.setHeader('Content-Type', EMAIL_LOGO_CONTENT_TYPE);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('Content-Length', logo.length);
    res.send(logo);
  }
}
