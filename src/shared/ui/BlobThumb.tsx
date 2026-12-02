import React, { useEffect, useState } from "react";
import { db } from "@/core/db";

export const BlobThumb: React.FC<{ blobId: string | null; size?: number; alt?: string }> = ({
  blobId,
  size = 52,
  alt = "촬영 썸네일",
}) => {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!blobId) {
      setUrl(null);
      return;
    }
    let active = true;
    let objUrl: string | null = null;
    db.mediaBlobs
      .get(blobId)
      .then((row) => {
        if (!active || !row) return;
        objUrl = URL.createObjectURL(row.blob);
        setUrl(objUrl);
      })
      .catch(() => {});

    return () => {
      active = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [blobId]);

  if (!url) return null;
  return (
    <img
      src={url}
      alt={alt}
      style={{
        width: size,
        height: size,
        objectFit: "cover",
        border: "2px solid var(--ol)",
        flexShrink: 0,
        background: "#fff",
      }}
    />
  );
};
