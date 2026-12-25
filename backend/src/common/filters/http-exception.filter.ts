import {
  ExceptionFilter,
  BadRequestException,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
} from '@nestjs/common';

// PostgreSQL refusing a malformed id (e.g. /transits/abc): a client error.
const INVALID_ID = /invalid input syntax for type (uuid|integer|bigint)/;

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const exception =
      error instanceof Error && INVALID_ID.test(error.message)
        ? new BadRequestException('Identifiant invalide')
        : error;
    if (!(exception instanceof HttpException)) {
      console.error('Unhandled exception:', exception);
    }
    const ctx = host.switchToHttp();
    const response = ctx.getResponse();
    const request = ctx.getRequest();

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    const message =
      exception instanceof HttpException
        ? exception.getResponse()
        : 'Erreur interne du serveur';

    response.status(status).json({
      success: false,
      statusCode: status,
      timestamp: new Date().toISOString(),
      path: request.url,
      message,
    });
  }
}
