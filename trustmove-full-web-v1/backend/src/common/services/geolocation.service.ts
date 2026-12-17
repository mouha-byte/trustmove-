import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { lastValueFrom } from 'rxjs';
import { recordExternal } from '../telemetry/request-metrics.js';

interface GeoLocationResult {
  city: string | null;
  region: string | null;
  country: string | null;
  countryCode: string | null;
  timezone: string | null;
  isPrivate: boolean;
}

interface GeoCacheEntry {
  data: GeoLocationResult;
  timestamp: number;
}

const CACHE_TTL = 24 * 60 * 60 * 1000; // 24 hours
const GEO_API_URL = 'http://ip-api.com/json/'; // Free tier: 45 req/min, no key needed

const PRIVATE_IP_RANGES = [
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2[0-9]|3[0-1])\./,
  /^127\./,
  /^::1$/,
  /^fe80::/i,
  /^fc00:/i,
  /^fd00:/i,
];

function isPrivateIp(ip: string): boolean {
  return PRIVATE_IP_RANGES.some((range) => range.test(ip));
}

function extractClientIp(req: any, trustedProxies: string[]): string {
  // `req.ip` is resolved by Express using the `trust proxy` setting, so it is
  // already the real client IP when TRUST_PROXY is configured correctly and
  // the direct peer address otherwise. Prefer it: client-supplied
  // X-Forwarded-For / X-Real-IP headers are only honored when an explicit
  // trusted-proxy list is configured.
  const reqIp = req?.ip;
  if (reqIp && !isPrivateIp(reqIp)) {
    return String(reqIp).replace('::ffff:', '');
  }

  if (trustedProxies.length > 0) {
    const forwardedFor = req?.headers?.['x-forwarded-for'];
    if (forwardedFor) {
      const ips = forwardedFor.split(',').map((ip: string) => ip.trim());
      const clientIp = ips[0];
      if (clientIp && !isPrivateIp(clientIp)) {
        return clientIp;
      }
    }

    const realIp = req?.headers?.['x-real-ip'];
    if (realIp && !isPrivateIp(realIp)) {
      return realIp;
    }
  }

  // Fallback to socket remote address
  const socketIp = req?.socket?.remoteAddress;
  if (socketIp && !isPrivateIp(socketIp)) {
    return socketIp.replace('::ffff:', ''); // Remove IPv6 prefix for IPv4
  }

  return 'unknown';
}

@Injectable()
export class GeolocationService implements OnModuleInit {
  private readonly logger = new Logger(GeolocationService.name);
  private readonly cache = new Map<string, GeoCacheEntry>();
  private trustedProxies: string[] = [];

  constructor(
    private config: ConfigService,
    private httpService: HttpService,
  ) {}

  async onModuleInit(): Promise<void> {
    // TRUST_PROXY may be 'true' | 'false' | hop-count | "ip1,ip2,...".
    // Only an explicit IP/CIDR list populates trustedProxies; 'true' and hop
    // counts are already handled by Express' trust-proxy resolution of req.ip.
    const proxyConfig = this.config.get<unknown>('trustedProxy.value', false);
    if (Array.isArray(proxyConfig)) {
      this.trustedProxies = proxyConfig
        .map((p) => String(p).trim())
        .filter(Boolean);
      this.logger.log(
        `Trusted proxies configured: ${this.trustedProxies.join(', ')}`,
      );
    }
  }

  /**
   * Get geolocation for an IP address.
   * Returns null for private/unknown IPs or if geolocation fails.
   */
  async getLocation(ip: string): Promise<GeoLocationResult> {
    if (!ip || ip === 'unknown' || isPrivateIp(ip)) {
      return this.getPrivateLocation();
    }

    // Check cache
    const cached = this.cache.get(ip);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
      return cached.data;
    }

    // Fetch from geolocation API
    const externalStart = performance.now();
    try {
      const response = await lastValueFrom(
        this.httpService.get(`${GEO_API_URL}${ip}`, {
          params: { fields: 'city,region,country,countryCode,timezone,status' },
          timeout: 2500,
        }),
      );
      recordExternal(performance.now() - externalStart);

      if (response.data?.status === 'success') {
        const result: GeoLocationResult = {
          city: response.data.city || null,
          region: response.data.regionName || null,
          country: response.data.country || null,
          countryCode: response.data.countryCode || null,
          timezone: response.data.timezone || null,
          isPrivate: false,
        };

        this.cache.set(ip, { data: result, timestamp: Date.now() });
        return result;
      }

      this.logger.warn(`Geolocation API returned error for IP ${ip}: ${response.data?.message}`);
      return this.getUnavailableLocation();
    } catch (error) {
      recordExternal(performance.now() - externalStart);
      this.logger.error(`Geolocation failed for IP ${ip}: ${(error as Error).message}`);
      return this.getUnavailableLocation();
    }
  }

  /**
   * Extract client IP from request, considering trusted proxies.
   */
  getClientIp(req: any): string {
    return extractClientIp(req, this.trustedProxies);
  }

  /**
   * Format location for display in emails.
   */
  formatLocation(location: GeoLocationResult): string {
    if (location.isPrivate) {
      return 'Réseau local';
    }
    if (!location.city && !location.country) {
      return 'Localisation indisponible';
    }
    const parts = [location.city, location.region, location.country].filter(Boolean);
    return parts.length > 0 ? parts.join(', ') : 'Localisation indisponible';
  }

  private getPrivateLocation(): GeoLocationResult {
    return {
      city: null,
      region: null,
      country: null,
      countryCode: null,
      timezone: null,
      isPrivate: true,
    };
  }

  private getUnavailableLocation(): GeoLocationResult {
    return {
      city: null,
      region: null,
      country: null,
      countryCode: null,
      timezone: null,
      isPrivate: false,
    };
  }

  /**
   * Clear cache (for testing or manual refresh).
   */
  clearCache(): void {
    this.cache.clear();
  }
}