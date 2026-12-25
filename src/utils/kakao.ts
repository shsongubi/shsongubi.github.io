/* 카카오맵 JavaScript SDK 불러오기 (지도 + 장소 검색).
   JavaScript 키는 원래 웹페이지에 드러나는 키이고, 카카오 개발자 설정에 등록한 도메인(https://shsongubi.github.io)에서만 동작한다. */
export const KAKAO_JS_KEY = '0f18dcfa205298951a193d61359ae4e7';

// 이 앱에서 쓰는 만큼만 적은 타입
/* eslint-disable @typescript-eslint/no-explicit-any */
export type Kakao = any;
declare global {
    interface Window {
        kakao?: Kakao;
    }
}

let loading: Promise<Kakao | null> | null = null;

/** SDK를 한 번만 불러온다. 실패하거나 8초 안에 안 되면 null (→ OpenStreetMap으로) */
export function loadKakao(): Promise<Kakao | null> {
    if (loading) return loading;
    loading = new Promise(resolve => {
        if (!KAKAO_JS_KEY || typeof document === 'undefined') return resolve(null);
        const done = (k: Kakao | null) => {
            clearTimeout(timer);
            resolve(k);
        };
        const timer = setTimeout(() => done(null), 8000);
        const ready = () => {
            try {
                window.kakao.maps.load(() => done(window.kakao?.maps?.services ? window.kakao : null));
            } catch {
                done(null);
            }
        };
        if (window.kakao?.maps) return ready();
        const s = document.createElement('script');
        s.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${KAKAO_JS_KEY}&libraries=services&autoload=false`;
        s.async = true;
        s.onload = ready;
        s.onerror = () => done(null);
        document.head.appendChild(s);
    });
    return loading;
}

/** 이미 불러온 SDK (없으면 null) */
export const kakaoNow = (): Kakao | null => (window.kakao?.maps?.services ? window.kakao : null);
