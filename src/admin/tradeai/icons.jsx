// The line icons of TradeAI, drawn here so the page loads no icon font.
import React from "react";

export const I = ({ d, size = 18, fill = "none" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={fill} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
);
export const IcNew = () => <I d={<path d="M12 5v14M5 12h14" />} />;
export const IcSide = () => <I d={<><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9 4v16" /></>} />;
export const IcSearch = () => <I size={16} d={<><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>} />;
export const IcSend = () => <I d={<path d="M12 19V5M5 12l7-7 7 7" />} />;
export const IcPlus = () => <I size={22} d={<path d="M12 5v14M5 12h14" />} />;
export const IcFile = () => <I size={16} d={<><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z" /><path d="M14 3v5h5" /></>} />;
export const IcX = () => <I size={14} d={<path d="M6 6l12 12M18 6 6 18" />} />;
export const IcStop = () => <I fill="currentColor" d={<rect x="7" y="7" width="10" height="10" rx="2" />} />;
export const IcCopy = () => <I size={16} d={<><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V6a2 2 0 0 1 2-2h9" /></>} />;
export const IcCheck = () => <I size={16} d={<path d="m5 12 5 5 9-10" />} />;
export const IcEdit = () => <I size={16} d={<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z" />} />;
export const IcRetry = () => <I size={16} d={<><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" /></>} />;
export const IcPin = () => <I size={15} d={<path d="M9 4h6l-1 6 4 3H6l4-3-1-6ZM12 13v7" />} />;
export const IcTrash = () => <I size={15} d={<><path d="M4 7h16M10 11v6M14 11v6" /><path d="M6 7l1 13h10l1-13M9 7V4h6v3" /></>} />;
export const IcMore = () => <I size={16} d={<><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></>} />;
export const IcDown = () => <I d={<path d="M12 5v14M5 12l7 7 7-7" />} />;
export const IcArrow = () => <I size={16} d={<path d="M5 12h14M13 6l6 6-6 6" />} />;
export const IcRefresh = () => <I size={15} d={<><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" /></>} />;
export const IcMic = () => <I size={17} d={<><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>} />;
export const IcGear = () => <I size={16} d={<><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" /></>} />;
export const IcExport = () => <I size={16} d={<><path d="M12 3v12M7 10l5 5 5-5" /><path d="M5 21h14" /></>} />;
// the chat layout of 5 Dec 2026: the sidebar's entries, a private chat, voice mode, the menus in the composer
export const IcGhost = () => <I size={18} d={<><path d="M5 20V10a7 7 0 0 1 14 0v10l-2.3-1.6L14.4 20 12 18.4 9.6 20l-2.3-1.6L5 20Z" /><circle cx="9.5" cy="10.5" r="0.6" fill="currentColor" /><circle cx="14.5" cy="10.5" r="0.6" fill="currentColor" /></>} />;
export const IcWave = () => <I size={17} d={<path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2" />} />;
export const IcChev = () => <I size={14} d={<path d="m6 9 6 6 6-6" />} />;
export const IcEngines = () => <I size={17} d={<><rect x="3" y="3" width="7" height="7" rx="2" /><rect x="14" y="3" width="7" height="7" rx="2" /><rect x="3" y="14" width="7" height="7" rx="2" /><path d="M14 17.5h7M17.5 14v7" /></>} />;
export const IcBook = () => <I size={17} d={<><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5v-15Z" /><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5" /></>} />;
export const IcCards = () => <I size={17} d={<><rect x="3" y="5" width="14" height="14" rx="2.5" /><path d="M7 3h11a3 3 0 0 1 3 3v11" /></>} />;
export const IcFilter = () => <I size={15} d={<path d="M4 6h16M7 12h10M10 18h4" />} />;
export const IcAt = () => <I size={16} d={<><circle cx="12" cy="12" r="4" /><path d="M16 12v1.5a2.5 2.5 0 0 0 5 0V12a9 9 0 1 0-3.5 7.1" /></>} />;
export const IcBolt = () => <I size={16} d={<path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" />} />;
// Chat Trade (5 Dec 2026): NSE intraday orders from the owner's typed words, each sent only after a press on its card
export const IcTrade = ({ size = 17 }) => <I size={size} d={<><path d="M3 17l6-6 4 4 8-8" /><path d="M15 7h6v6" /></>} />;
// the phone and tablet app bar (6 Dec 2026)
export const IcChat = () => <I size={20} d={<path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.2A8 8 0 1 1 20 12Z" />} />;
export const IcList = () => <I size={20} d={<><path d="M8 6h12M8 12h12M8 18h12" /><circle cx="4" cy="6" r="0.8" fill="currentColor" /><circle cx="4" cy="12" r="0.8" fill="currentColor" /><circle cx="4" cy="18" r="0.8" fill="currentColor" /></>} />;
export const IcSpeak = () => <I size={16} d={<path d="M4 10v4h4l5 4V6l-5 4H4ZM16.5 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11" />} />;
export const IcBox = () => <I size={15} d={<path d="M4 8h16v11H4zM3 4h18v4H3zM10 12h4" />} />;
export const IcClock = () => <I size={17} d={<><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3 2" /></>} />;
export const IcChart = () => <I size={17} d={<path d="M4 20V10M10 20V4M16 20v-7M21 20H3" />} />;
export const IcPulse = () => <I size={17} d={<path d="M3 12h4l3-8 4 16 3-8h4" />} />;
export const IcSliders = () => <I size={17} d={<path d="M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5" />} />;
export const IcHelp = () => <I size={17} d={<><circle cx="12" cy="12" r="8.5" /><path d="M9.7 9.6a2.4 2.4 0 1 1 3.4 2.2c-.7.4-1.1.9-1.1 1.7M12 16.4v.1" /></>} />;
export const IcStar = () => <I size={17} d={<path d="m12 4 2.4 5 5.6.7-4.1 3.8 1.1 5.5-5-2.8-5 2.8 1.1-5.5L4 9.7l5.6-.7Z" />} />;
export const IcGrid = () => <I size={17} d={<path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" />} />;
