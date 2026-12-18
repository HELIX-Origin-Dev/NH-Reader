/**
 * Custom native Android Capacitor plugins implemented in
 * `android/app/src/main/java/com/helixorigin/nhreader/`.
 */
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type {
  DownloadFormat,
  DownloadProgress,
  DownloadedGallery,
  NhGalleryDetail,
} from '../../shared/types';

export interface HelixSecureStoragePlugin {
  /** Read an encrypted secret from Android Keystore-backed storage. */
  getSecret(options: { key: string }): Promise<{ value: string | null }>;
  /** Encrypt and store a secret in Android Keystore-backed storage. */
  setSecret(options: { key: string; value: string }): Promise<void>;
  /** Remove a stored secret key if present. */
  removeSecret(options: { key: string }): Promise<void>;
}

export interface HelixCloudflareSessionInfo {
  userAgent: string;
  cookieHeader: string;
  hasClearance: boolean;
}

export interface HelixCloudflareVerifyResult extends HelixCloudflareSessionInfo {
  verified: boolean;
}

export interface HelixCloudflarePlugin {
  /** Retrieve the WebView User-Agent and cf_clearance cookies without logging them. */
  getSessionInfo(): Promise<HelixCloudflareSessionInfo>;
  /** Open the interactive Android WebView modal for Cloudflare verification. */
  verify(options?: { url?: string }): Promise<HelixCloudflareVerifyResult>;
}

export interface NativeDownloadPageTask {
  number: number;
  fileName: string;
  urls: string[];
}

export interface HelixDownloadsStartOptions {
  galleryId: number;
  title: string;
  format: DownloadFormat;
  coverExt: string;
  coverUrls: string[];
  pages: NativeDownloadPageTask[];
  maxConcurrency: number;
  throttleKbps: number;
  maxRetries: number;
  retryBaseDelaySec: number;
}

export interface HelixDownloadsPlugin {
  startDownload(options: HelixDownloadsStartOptions): Promise<void>;
  cancelDownload(options: { galleryId: number }): Promise<void>;
  retryDownload(options: { galleryId: number }): Promise<void>;
  clearFinished(): Promise<{ active: DownloadProgress[] }>;
  removeDownload(options: { galleryId: number }): Promise<{ downloads: DownloadedGallery[] }>;
  listDownloads(): Promise<{ downloads: DownloadedGallery[] }>;
  getActive(): Promise<{ active: DownloadProgress[] }>;
  listOfflinePages(options: { galleryId: number }): Promise<{ pages: string[] }>;
  openOfflineGallery(options: { galleryId: number }): Promise<{ gallery: NhGalleryDetail | null }>;
  openFolder(options: { galleryId: number }): Promise<void>;
  addListener(
    eventName: 'downloadProgress',
    listenerFunc: (progress: DownloadProgress) => void
  ): Promise<PluginListenerHandle>;
}

export const HelixSecureStorage =
  registerPlugin<HelixSecureStoragePlugin>('HelixSecureStorage');

export const HelixCloudflare =
  registerPlugin<HelixCloudflarePlugin>('HelixCloudflare');

export const HelixDownloads =
  registerPlugin<HelixDownloadsPlugin>('HelixDownloads');
