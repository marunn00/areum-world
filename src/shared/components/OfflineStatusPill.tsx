import React, { useState } from "react";
import { BottomSheet } from "@/shared/ui/BottomSheet";

export const OfflineStatusPill: React.FC<{ offline: boolean }> = ({ offline }) => {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        className={offline ? "offline-pill" : "week-pill"}
        style={{ minHeight: 34, cursor: "pointer" }}
        aria-label={offline ? "오프라인 로컬 작동 상태 안내 열기" : "오프라인 로컬 준비 상태 안내 열기"}
        onClick={() => setOpen(true)}
      >
        {offline ? "오프라인 로컬" : "로컬 작동"}
      </button>

      <BottomSheet open={open} title={offline ? "인터넷 없이 로컬로 작동 중이에요" : "인터넷 없이도 기기 안에서 작동해요"} onClose={() => setOpen(false)}>
        <p className="sub-text">
          이 앱은 서버로 사진이나 기록을 보내지 않아요. 첫 접속 때 핵심 데이터를 기기에 저장해 두기 때문에 지하·엘리베이터·데이터 절약 상태에서도 바로 쓸 수 있어요.
        </p>
        <ul className="steps-list">
          <li>전국 198개 시군구 배출 규칙 및 1인가구 TOP 10</li>
          <li>분리배출 3D 정리 보드 (8품목 21장면 · 수거함 9종)</li>
          <li>묶음 사진 로컬 분석 · 개인정보(송장) 자동 가림</li>
          <li>일상 단계(오늘 판 · 외출 보관함 · 장보기 · 이사 비교)와 미니게임 4종</li>
          <li>식약처 영양 목록 5,572개 및 대체품 비교</li>
        </ul>
        <p className="tiny">
          외부 공식 확인 링크 열기만 인터넷이 필요하며, 내 기록은 기기 안에만 보관됩니다.
        </p>
        <button type="button" className="btn pri" style={{ width: "100%" }} onClick={() => setOpen(false)}>
          확인했어요
        </button>
      </BottomSheet>
    </>
  );
};
