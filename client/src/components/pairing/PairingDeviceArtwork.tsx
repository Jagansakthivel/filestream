import React, { useId } from "react";

/** Soft, dimensional device artwork based on the supplied pairing reference. */
export const PairingDeviceArtwork: React.FC = () => {
  const id = useId().replace(/:/g, "");
  const paint = (name: string) => `url(#${id}-${name})`;
  return (
    <svg className="pair-device-art" viewBox="0 0 550 355" fill="none" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={id+"-frame"} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#202322"/><stop offset=".48" stopColor="#575852"/><stop offset="1" stopColor="#252724"/>
        </linearGradient>
        <linearGradient id={id+"-metal"} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#e5e5e1"/><stop offset=".35" stopColor="#bcbebd"/><stop offset="1" stopColor="#777c7a"/>
        </linearGradient>
        <linearGradient id={id+"-sky"} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#fdfdfb"/><stop offset="1" stopColor="#edf1e8"/>
        </linearGradient>
        <linearGradient id={id+"-far"} x1="0" y1="0" x2=".8" y2="1">
          <stop stopColor="#d2dfc4"/><stop offset=".5" stopColor="#9aaf8b"/><stop offset="1" stopColor="#749171"/>
        </linearGradient>
        <linearGradient id={id+"-mid"} x1="0" y1="0" x2="0.8" y2="1">
          <stop stopColor="#a3bb92"/><stop offset="1" stopColor="#486d51"/>
        </linearGradient>
        <linearGradient id={id+"-near"} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#6e9a6d"/><stop offset="1" stopColor="#31583e"/>
        </linearGradient>
        <radialGradient id={id+"-sun"} cx=".3" cy=".25" r=".85">
          <stop stopColor="#ffb04c"/><stop offset=".6" stopColor="#fa8b36"/><stop offset="1" stopColor="#ec6429"/>
        </radialGradient>
        <linearGradient id={id+"-arrow"} x1="0" y1="0" x2="1" y2=".2">
          <stop stopColor="#d8a283" stopOpacity=".2"/><stop offset=".45" stopColor="#dc966f"/><stop offset="1" stopColor="#a49b8d"/>
        </linearGradient>
        <filter id={id+"-shadow"} x="-40%" y="-40%" width="180%" height="200%">
          <feDropShadow dx="0" dy="8" stdDeviation="7" floodColor="#151a12" floodOpacity=".29"/>
          <feDropShadow dx="0" dy="18" stdDeviation="16" floodColor="#33382b" floodOpacity=".16"/>
        </filter>
        <filter id={id+"-glow"} x="-80%" y="-80%" width="260%" height="260%">
          <feGaussianBlur stdDeviation="10"/>
        </filter>
        <symbol id={id+"-landscape"} viewBox="0 0 340 196">
          <rect width="340" height="196" fill={paint("sky")}/>
          <circle cx="270" cy="59" r="34" fill="#ff9b46" opacity=".26" filter={paint("glow")}/>
          <circle cx="270" cy="58" r="28" fill={paint("sun")}/>
          <path d="M0 147 105 76Q115 68 125 78L181 127 225 64Q231 57 240 66L340 152V196H0Z" fill={paint("far")}/>
          <path d="M0 160 57 118Q69 108 78 119L92 130Q101 138 112 126L128 108 166 146 218 86Q230 75 239 93L264 126Q273 138 285 137L340 151V196H0Z" fill={paint("mid")}/>
          <path d="M0 174Q38 151 64 146Q94 138 116 154T166 163Q195 156 213 138L239 113Q249 103 257 118L340 175V196H0Z" fill={paint("near")}/>
          <path d="M0 187Q60 157 120 183T228 173Q266 156 340 178V196H0Z" fill="#355b41" opacity=".48"/>
        </symbol>
        <clipPath id={id+"-laptop-screen"}><rect x="35" y="106" width="340" height="196" rx="3"/></clipPath>
        <clipPath id={id+"-phone-screen"}><rect x="435" y="141" width="98" height="190" rx="14"/></clipPath>
      </defs>
      <g className="pair-device-arrow">
        <path className="pair-device-signal" d="M320 78C380 18 446 47 482 101" stroke={paint("arrow")} strokeWidth="3.4" strokeLinecap="round" strokeDasharray="5 9"/>
        <path d="m470 99 17 10 3-19" fill="#a79e91" stroke="#a79e91" strokeWidth="2" strokeLinejoin="round"/>
      </g>
      <g filter={paint("shadow")}>
        <rect x="24" y="95" width="362" height="218" rx="11" fill={paint("frame")} stroke="#85867f" strokeWidth="1.2"/>
        <rect x="31" y="102" width="348" height="204" rx="5" fill="#171b18"/>
        <g clipPath={paint("laptop-screen")}><use href={"#"+id+"-landscape"} x="35" y="106" width="340" height="196"/></g>
        <circle cx="205" cy="100" r="1.6" fill="#a2a39c" opacity=".6"/>
        <path d="M7 312H403L399 321Q391 330 368 330H42Q16 330 9 321Z" fill={paint("metal")}/>
        <path d="M7 312H403L399 317H11Z" fill="#dedfdc"/>
        <path d="M173 312H237Q235 320 226 320H184Q175 320 173 312Z" fill="#919792"/>
        <path d="M43 329H367" stroke="#777c76" strokeOpacity=".55"/>
      </g>
      <g filter={paint("shadow")}>
        <rect x="427" y="133" width="114" height="206" rx="20" fill={paint("frame")} stroke="#81847c" strokeWidth="1.2"/>
        <rect x="432" y="138" width="104" height="196" rx="17" fill="#141715"/>
        <g clipPath={paint("phone-screen")}>
          <rect x="435" y="141" width="98" height="190" fill="#fdfdfb"/>
          <svg x="442" y="169" width="84" height="125" viewBox="0 0 340 196" preserveAspectRatio="xMidYMid slice">
            <use href={"#"+id+"-landscape"} width="340" height="196"/>
          </svg>
        </g>
        <path d="M458 141H510L507 146Q505 149 501 149H467Q461 149 458 141Z" fill="#474b45"/>
        <rect x="469" y="324" width="30" height="2" rx="1" fill="#a6a9a0" opacity=".5"/>
      </g>
    </svg>
  );
};
