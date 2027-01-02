import QRCode from 'qrcode';
import { config } from '@config/index.js';

export const quizUrl = (lessonId: string) =>
  new URL(`/lessons/${lessonId}`, config.LEARNING_HARNESS_WEBSITE_URL).href;

export const quizQrCodeUrl = (lessonId: string) =>
  new URL(`/learning-harness/lessons/${lessonId}/qr.png`, config.BACKEND_URL).href;

export const quizQrCode = (lessonId: string): Promise<Buffer> =>
  QRCode.toBuffer(quizUrl(lessonId), { scale: 16, margin: 4, errorCorrectionLevel: 'M' });
