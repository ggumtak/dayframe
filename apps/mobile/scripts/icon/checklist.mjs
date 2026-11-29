// Punch the rows through the paper so the monochrome layer also works with launcher-selected colours.
export const checklistMark = (paper, tab, scale = 1) => `
  <defs><mask id="rows">
    <rect width="108" height="108" fill="white"/>
    <g fill="none" stroke="black" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="m35 48 4 4 7-9 M53 48h18 M53 65h14"/>
      <rect x="35.5" y="61" width="8" height="8" rx="2" stroke-width="3.5"/>
    </g>
  </mask></defs>
  <g transform="translate(54 54) scale(${scale}) translate(-54 -54)">
    <rect x="25" y="22" width="58" height="67" rx="11" fill="${paper}" mask="url(#rows)"/>
    <rect x="41" y="18" width="26" height="10" rx="5" fill="${tab}"/>
  </g>`;
