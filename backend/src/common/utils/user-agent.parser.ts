import { Logger } from '@nestjs/common';

interface DeviceInfo {
  type: 'mobile' | 'desktop' | 'tablet' | 'unknown';
  os: string | null;
  browser: string | null;
  app: string | null;
  appVersion: string | null;
  deviceModel: string | null;
  raw: string;
}

const logger = new Logger('UserAgentParser');

/**
 * Parse User-Agent string into readable device information.
 * This is a lightweight parser - for production, consider using a library like 'ua-parser-js'.
 */
export function parseUserAgent(userAgent: string): DeviceInfo {
  const ua = userAgent || '';
  const result: DeviceInfo = {
    type: 'unknown',
    os: null,
    browser: null,
    app: null,
    appVersion: null,
    deviceModel: null,
    raw: ua,
  };

  if (!ua) {
    return result;
  }

  // TrustMove Mobile App detection (highest priority)
  if (/trustmove/i.test(ua)) {
    result.app = 'TrustMove Mobile';
    const versionMatch = ua.match(/trustmove\/([\d.]+)/i);
    if (versionMatch) result.appVersion = versionMatch[1];

    // Detect platform from TrustMove UA
    if (/android/i.test(ua)) {
      result.type = 'mobile';
      result.os = 'Android';
    } else if (/iphone|ipad|ios/i.test(ua)) {
      result.type = /ipad/i.test(ua) ? 'tablet' : 'mobile';
      result.os = 'iOS';
    }
    return result;
  }

  // OKHTTP detection (common for Android apps)
  if (/okhttp/i.test(ua)) {
    result.app = 'Application Android (okhttp)';
    const versionMatch = ua.match(/okhttp\/([\d.]+)/i);
    if (versionMatch) result.appVersion = versionMatch[1];
    result.type = 'mobile';
    result.os = 'Android';
    return result;
  }

  // Mobile detection
  const isMobile = /mobile|android|iphone|ipod|blackberry|opera mini|iemobile/i.test(ua);
  const isTablet = /ipad|tablet|playbook|silk/i.test(ua);

  if (isTablet) {
    result.type = 'tablet';
  } else if (isMobile) {
    result.type = 'mobile';
  } else {
    result.type = 'desktop';
  }

  // OS detection
  if (/windows nt 10\.0/i.test(ua)) result.os = 'Windows 10';
  else if (/windows nt 6\.3/i.test(ua)) result.os = 'Windows 8.1';
  else if (/windows nt 6\.2/i.test(ua)) result.os = 'Windows 8';
  else if (/windows nt 6\.1/i.test(ua)) result.os = 'Windows 7';
  else if (/windows nt/i.test(ua)) result.os = 'Windows';
  else if (/mac os x 10[_\d]+/i.test(ua)) result.os = 'macOS';
  else if (/mac os x/i.test(ua)) result.os = 'macOS';
  else if (/macintosh/i.test(ua)) result.os = 'macOS';
  else if (/android/i.test(ua)) result.os = 'Android';
  else if (/iphone|ipad|ipod/i.test(ua)) result.os = 'iOS';
  else if (/linux/i.test(ua)) result.os = 'Linux';

  // Browser detection
  if (/edg\//i.test(ua)) result.browser = 'Microsoft Edge';
  else if (/chrome|crios/i.test(ua)) result.browser = 'Chrome';
  else if (/firefox|fxios/i.test(ua)) result.browser = 'Firefox';
  else if (/safari/i.test(ua)) result.browser = 'Safari';
  else if (/opera|opr\//i.test(ua)) result.browser = 'Opera';
  else if (/msie|trident/i.test(ua)) result.browser = 'Internet Explorer';

  // App detection for known apps
  if (/whatsapp/i.test(ua)) {
    result.app = 'WhatsApp';
  } else if (/instagram/i.test(ua)) {
    result.app = 'Instagram';
  } else if (/facebook/i.test(ua)) {
    result.app = 'Facebook';
  } else if (/twitter|tweet/i.test(ua)) {
    result.app = 'Twitter/X';
  } else if (/linkedin/i.test(ua)) {
    result.app = 'LinkedIn';
  }

  // Extract app version if present
  const appVersionMatch = ua.match(/(?:version|v)\/([\d.]+)/i);
  if (appVersionMatch && result.app) {
    result.appVersion = appVersionMatch[1];
  }

  // Device model detection (limited)
  const modelMatch = ua.match(/\(([^)]+)\)/);
  if (modelMatch) {
    const modelInfo = modelMatch[1];
    // Extract device model from parentheses
    if (/iphone/i.test(modelInfo)) result.deviceModel = 'iPhone';
    else if (/ipad/i.test(modelInfo)) result.deviceModel = 'iPad';
    else if (/android/i.test(modelInfo)) {
      const model = modelInfo.match(/;\s*([^;]+)\s*build/i);
      if (model) result.deviceModel = model[1].trim();
    }
  }

  return result;
}

/**
 * Format device info for display in emails.
 */
export function formatDeviceForEmail(device: DeviceInfo): string {
  const parts: string[] = [];

  // App name takes priority
  if (device.app) {
    parts.push(device.app);
    if (device.appVersion) {
      parts.push(`v${device.appVersion}`);
    }
  }

  // Otherwise use OS + Browser
  if (!device.app) {
    if (device.os) parts.push(device.os);
    if (device.browser) parts.push(device.browser);
  }

  // Add device type
  if (device.type !== 'unknown') {
    const typeLabels: Record<string, string> = {
      mobile: 'Téléphone',
      tablet: 'Tablette',
      desktop: 'Ordinateur',
    };
    parts.push(typeLabels[device.type] || device.type);
  }

  return parts.length > 0 ? parts.join(' / ') : 'Appareil inconnu';
}

/**
 * Format device info for internal logging (more detailed).
 */
export function formatDeviceForLogging(device: DeviceInfo): string {
  const parts: string[] = [];

  if (device.app) parts.push(`App: ${device.app}`);
  if (device.appVersion) parts.push(`v${device.appVersion}`);
  if (device.os) parts.push(`OS: ${device.os}`);
  if (device.browser) parts.push(`Browser: ${device.browser}`);
  if (device.deviceModel) parts.push(`Model: ${device.deviceModel}`);
  if (device.type !== 'unknown') parts.push(`Type: ${device.type}`);

  return parts.length > 0 ? parts.join(' | ') : 'Unknown device';
}