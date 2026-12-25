import { createHash, randomUUID } from "node:crypto";

export interface UploadResult {
  url: string;
  provider: string;
}

export interface StorageProvider {
  upload(file: File | Blob, path: string): Promise<UploadResult>;
  delete(url: string, expectedPath: string): Promise<void>;
}

function getCloudinaryConfig() {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;
  if (!cloudName || !apiKey || !apiSecret) {
    throw new Error("Cloudinary image storage is not configured.");
  }
  return { cloudName, apiKey, apiSecret };
}

function signature(params: Record<string, string>, apiSecret: string) {
  const serialized = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join("&");
  return createHash("sha1").update(`${serialized}${apiSecret}`).digest("hex");
}

class CloudinaryStorageProvider implements StorageProvider {
  async upload(file: File | Blob, path: string): Promise<UploadResult> {
    const { cloudName, apiKey, apiSecret } = getCloudinaryConfig();
    if (!/^profiles\/[a-zA-Z0-9_-]+$/.test(path)) {
      throw new Error("Invalid profile image path.");
    }

    // A unique id per upload so earlier photos are never overwritten.
    const params = {
      overwrite: "false",
      public_id: `${path}/${randomUUID()}`,
      timestamp: Math.floor(Date.now() / 1000).toString(),
    };
    const body = new FormData();
    body.append("file", file, "profile-image");
    body.append("api_key", apiKey);
    body.append("overwrite", params.overwrite);
    body.append("public_id", params.public_id);
    body.append("timestamp", params.timestamp);
    body.append("signature", signature(params, apiSecret));

    const response = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
      method: "POST",
      body,
    });
    if (!response.ok) throw new Error(`Cloudinary upload failed with status ${response.status}.`);

    const result = (await response.json()) as { secure_url?: string };
    if (!result.secure_url) throw new Error("Cloudinary did not return an image URL.");
    return { url: result.secure_url, provider: "cloudinary" };
  }

  async delete(url: string, expectedPath: string): Promise<void> {
    const { cloudName, apiKey, apiSecret } = getCloudinaryConfig();
    const parsedUrl = new URL(url);
    const prefix = `/${cloudName}/image/upload/`;
    if (parsedUrl.hostname !== "res.cloudinary.com" || !parsedUrl.pathname.startsWith(prefix)) {
      throw new Error("The image does not belong to this Cloudinary account.");
    }

    const segments = parsedUrl.pathname.slice(prefix.length).split("/");
    if (segments[0]?.match(/^v\d+$/)) segments.shift();
    const publicId = segments.join("/").replace(/\.[a-zA-Z0-9]+$/, "");
    // expectedPath is the owner's folder, e.g. profiles/<userId>. Accept the
    // legacy single image at that path and any photo stored inside it.
    const isOwned = publicId === expectedPath || publicId.startsWith(`${expectedPath}/`);
    if (!/^profiles\/[a-zA-Z0-9_-]+(\/[a-zA-Z0-9_-]+)?$/.test(publicId) || !isOwned) {
      throw new Error("The image is not a managed profile image.");
    }

    const params = {
      public_id: publicId,
      timestamp: Math.floor(Date.now() / 1000).toString(),
    };
    const body = new URLSearchParams({
      ...params,
      api_key: apiKey,
      signature: signature(params, apiSecret),
    });
    const response = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/destroy`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    if (!response.ok) throw new Error(`Cloudinary deletion failed with status ${response.status}.`);
    const result = (await response.json()) as { result?: string };
    if (result.result !== "ok" && result.result !== "not found") {
      throw new Error("Cloudinary did not confirm image deletion.");
    }
  }
}

export function getStorageProvider(): StorageProvider {
  if (process.env.IMAGE_STORAGE_PROVIDER !== "cloudinary") {
    throw new Error("IMAGE_STORAGE_PROVIDER must be set to cloudinary.");
  }
  return new CloudinaryStorageProvider();
}
