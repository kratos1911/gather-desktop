export const publicTrial = import.meta.env.VITE_GATHER_PUBLIC_TRIAL === "1";
export const supportEmail = (import.meta.env.VITE_GATHER_SUPPORT_EMAIL ??
  "") as string;
export function uploadLimit(media: string, trial = publicTrial): number {
  if (!trial) return 65536;
  if (
    media === "application/pdf" ||
    media.endsWith("wordprocessingml.document")
  )
    return 2097152;
  if (media === "image/png" || media === "image/jpeg") return 1048576;
  return 65536;
}
