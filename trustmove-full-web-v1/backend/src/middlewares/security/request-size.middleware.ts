import { Injectable, NestMiddleware, Logger } from '@nestjs/common';
import type { Request, Response, NextFunction } from 'express';
import * as express from 'express';
import { ConfigService } from '@nestjs/config';

interface RequestSizeConfig {
  jsonLimit?: string;
  urlencodedLimit?: string;
}

@Injectable()
export class RequestSizeMiddleware implements NestMiddleware {
  private readonly logger = new Logger(RequestSizeMiddleware.name);

  private readonly jsonParser: (
    req: Request,
    res: Response,
    next: NextFunction,
  ) => void;

  private readonly urlencodedParser: (
    req: Request,
    res: Response,
    next: NextFunction,
  ) => void;

  constructor(private readonly config: ConfigService) {
    const size = this.config.get<RequestSizeConfig>('requestSize', {});
    const jsonLimit = size?.jsonLimit ?? '1mb';
    const urlencodedLimit = size?.urlencodedLimit ?? '1mb';

    this.jsonParser = express.json({ limit: jsonLimit });
    this.urlencodedParser = express.urlencoded({
      limit: urlencodedLimit,
      extended: true,
    });
  }

  use(req: Request, res: Response, next: NextFunction): void {
    this.jsonParser(req, res, (err?: unknown) => {
      if (err) {
        this.logger.warn(
          `Request payload too large: ${(err as Error)?.message}`,
        );
        // NestJS global exception filter maps this to a consistent 413.
        return next(err);
      }
      this.urlencodedParser(req, res, (urlErr?: unknown) => {
        if (urlErr) {
          this.logger.warn(
            `Request payload too large: ${(urlErr as Error)?.message}`,
          );
          return next(urlErr);
        }
        next();
      });
    });
  }
}
