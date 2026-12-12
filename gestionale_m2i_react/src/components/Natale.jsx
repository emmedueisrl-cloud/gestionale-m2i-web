export function Agrifoglio() {
  return (
    <svg aria-hidden="true" viewBox="0 0 42 36" className="w-9 mr-1.5 print:hidden">
      <path fill="#249674" d="M22 26Q19 19 10 21Q12 15 4 14Q8 10 2 3Q10 7 14 2Q14 10 21 8Q18 15 22 17Z" />
      <path fill="#43b794" d="M23 25Q29 19 23 14Q30 15 30 8Q34 11 41 6Q37 13 41 17Q35 16 35 23Q29 20 23 25Z" />
      <path fill="none" stroke="#aeebc2" strokeWidth="1.2" d="M8 8L23 26L36 12" />
      <circle cx="18" cy="26" r="4.7" fill="#db2944" />
      <circle cx="27" cy="25" r="4.7" fill="#fc5361" />
      <circle cx="23" cy="31" r="4.5" fill="#b91b36" />
      <path stroke="white" strokeLinecap="round" strokeWidth="2" d="M16 24h.1M25 23h.1M21 30h.1" />
    </svg>
  );
}

export function Auguri({ chiaro }) {
  return (
    <div aria-hidden="true" className={`pointer-events-none flex h-full min-w-0 items-center justify-end gap-3 print:hidden ${chiaro ? 'text-emerald-800' : 'text-amber-100'}`}>
      <span className="hidden sm:inline font-serif italic text-xl tracking-wide">Buone feste</span>
      <svg viewBox="0 0 128 66" preserveAspectRatio="xMaxYMin meet" className="h-full w-28 max-w-full">
        <g fill="#e1ae55">
          <path d="M9 33Q10 40 15 41Q10 42 9 49Q8 42 3 41Q8 40 9 33M88 7Q89 14 94 15Q89 16 88 23Q87 16 82 15Q87 14 88 7M116 44L118 49L123 51L118 53L116 58L114 53L109 51L114 49Z" />
          <path stroke="#cca666" d="M31 0V22M64 0V34M105 0V18" />
          <path d="M27 18h8v6h-8zM59 30h10v6H59zM101 14h8v6h-8z" />
          <circle cx="31" cy="32" r="11" fill="#169671" />
          <circle cx="64" cy="47" r="15" fill="#d6344e" />
          <circle cx="105" cy="28" r="11" />
        </g>
        <path stroke="#fff4d1" strokeWidth="1.6" fill="none" d="M21 31Q31 38 41 31M51 44l6 4 7-5 7 5 6-4M51 49l6 4 7-5 7 5 6-4M96 32l14-13M100 37l14-13" />
        <path stroke="white" opacity=".8" fill="none" strokeWidth="2.4" strokeLinecap="round" d="M25 28l2-2M55 41l3-3M99 24l2-2" />
      </svg>
    </div>
  );
}
