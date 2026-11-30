// Geometry from the selected calendar artwork, in its original 560-unit coordinate space.
export const calendarBackground = '#0E201C';
const bindings = '<rect x="174" y="70" width="50" height="105" rx="25"/><rect x="335" y="70" width="50" height="105" rx="25"/>';
const details = (ink) => `
    <path d="m209 294 48 48 102-109" fill="none" stroke="${ink}" stroke-width="50" stroke-linecap="round" stroke-linejoin="round"/>
    <rect x="151" y="397" width="260" height="34" rx="17" fill="${ink}"/>`;
const page = (paper) => `<rect x="85" y="120" width="389" height="374" rx="56" fill="${paper}"/>`;

// Android tints nontransparent pixels together. Cut the check and rule out of the paper in single-colour icons.
export function checklistMark({ scale = 1, monochrome = false } = {}) {
  const mark = monochrome
    ? `<defs><mask id="calendar-cutouts"><rect width="560" height="560" fill="white"/>${details('black')}</mask></defs>
       <g fill="white" mask="url(#calendar-cutouts)">${page('white')}${bindings}</g>`
    : `${page('#FFF4DF')}<g fill="#041138">${bindings}</g>${details('#041138')}`;
  return `<g transform="translate(280 280) scale(${scale}) translate(-280 -280)">${mark}</g>`;
}
