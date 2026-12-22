import { Controller, Get, Param, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../../common/guards/jwt-auth.guard.js';
import { PaymentsService } from './payments.service.js';

/** Sends the client back to the app; the link covers blocked redirects. */
function clicToPayReturnPage(status: string): string {
  const title =
    status === 'succeeded'
      ? 'Paiement confirmé'
      : status === 'failed' || status === 'cancelled'
        ? 'Paiement non effectué'
        : 'Paiement en cours de vérification';
  const appUrl = 'trustmove://payment';
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="1;url=${appUrl}"><title>${title}</title>
<style>body{font-family:system-ui,sans-serif;text-align:center;padding:20vh 24px;color:#0b2540}
a{display:inline-block;margin-top:24px;padding:14px 28px;border-radius:12px;background:#0b4a82;color:#fff;text-decoration:none}</style>
</head><body><h1>${title}</h1><a href="${appUrl}">Retour à TrustMove</a></body></html>`;
}

/** Public: opened by the client's browser, which carries no access token. */
@ApiTags('Payments')
@Controller('payments/clictopay')
export class ClicToPayController {
  constructor(private payments: PaymentsService) {}

  @Get('return/:reference')
  @Public()
  @ApiOperation({ summary: 'Page shown when the client leaves ClicToPay' })
  async returnPage(@Param('reference') reference: string, @Res() res: Response) {
    // The status comes from the gateway, never from this URL's parameters.
    const status = await this.payments.clicToPayReturn(reference);
    res
      .type('html')
      .set('Cache-Control', 'no-store')
      .send(clicToPayReturnPage(status));
  }
}
