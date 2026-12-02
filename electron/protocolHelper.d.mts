export const APP_SCHEME: string;
export const APP_HOST: string;
export const APP_ORIGIN: string;
export function getMimeType(filePath: string): string;
export function resolveSafeDistPath(distDir: string, requestUrl: string): string | null;
export function isAllowedExternalUrl(rawUrl: string): boolean;
