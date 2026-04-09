export type PreviewStatus = "pending" | "processing" | "ready" | "failed";

export type Asset = {
  id: string;
  original_filename: string;
  ext: string;
  file_size: number;
  content_hash: string | null;
  uploader_name: string;
  batch_id: string;
  preview_status: PreviewStatus;
  preview_error: string | null;
  latitude: number | null;
  longitude: number | null;
  captured_at: string | null;
  exif_json: Record<string, unknown> | null;
  /** EXIF 中的机型/厂商展示名，用于筛选 */
  capture_device?: string | null;
  thumb_url: string | null;
  preview_url: string | null;
  is_raw: boolean;
  /** 后端根据扩展名推断；缺省按图片处理 */
  media_type?: "image" | "video";
  photo_group_id: string | null;
};

export type PhotoGroup = {
  id: string;
  batch_id: string;
  uploader_name: string;
  stem_normalized: string;
  primary_asset_id: string | null;
  member_asset_ids: string[];
  has_raw_member: boolean;
  /** 同组含静图+视频（如 iPhone 实况、三星动态照片） */
  has_live_photo_bundle?: boolean;
  /** 灯箱大图展示旋转角度，0/90/180/270；缩略图仍按原图裁切填充 */
  display_rotation: number;
  /** 分组内各资产扩展名标签，如 CR2、JPG */
  format_tags: string[];
  /** 分组内各资产去重后的拍摄设备（EXIF） */
  device_tags?: string[];
  /** 分组创建时间（上传入库时间） */
  created_at: string;
  primary: Asset;
};

export type DownloadFormat = "all" | "original" | "jpeg_only" | "raw_only";

export type PhotoComment = {
  id: string;
  photo_group_id: string;
  author_name: string;
  body: string;
  created_at: string;
};
