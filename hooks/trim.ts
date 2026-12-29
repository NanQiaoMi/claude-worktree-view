import { TINTS } from './graph'

export const METER = { width: 86, height: 8 }

/** 落后（向左）与领先（向右）的圆头进度条，数值是 0 到 100；出现时从中间长出来。 */
export function meterSvg(behind: number, ahead: number): string {
  const half = METER.width / 2 - 1.5
  const bar = (size: number, isLeft: boolean) => {
    const long = Math.max(5, (half * size) / 100)
    const at = isLeft ? 0 : METER.width - half
    const from = isLeft ? half - long : at
    return `<rect x="${at}" y="1.5" width="${half}" height="5" rx="2.5" fill="#8a8a85" opacity=".24"/>`
      + (size > 0 ? `<rect class="${isLeft ? 'l' : 'g'}" x="${from.toFixed(1)}" y="1.5" width="${long.toFixed(1)}" height="5" rx="2.5" fill="${isLeft ? '#8a8a85' : 'url(#a)'}"/>` : '')
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${METER.width}" height="${METER.height}" viewBox="0 0 ${METER.width} ${METER.height}"><style>.l,.g{transform-box:fill-box;animation:g .7s cubic-bezier(.2,.7,.2,1)}.l{transform-origin:right}.g{transform-origin:left}@keyframes g{0%{transform:scaleX(0)}}@media(prefers-reduced-motion:reduce){.l,.g{animation:none}}</style><linearGradient id="a"><stop stop-color="#3f9a5c"/><stop offset="1" stop-color="#6cc088"/></linearGradient>${bar(behind, true)}${bar(ahead, false)}</svg>`
}

const mark = (inside: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="14" viewBox="0 0 18 14">${inside}</svg>`

/** 图例：小图形配短词 */
export const LEGEND = [
  { text: '领先', source: mark(`<path d="M1 7H17" stroke="${TINTS[1]}" stroke-width="2.2" stroke-linecap="round"/><circle cx="6" cy="7" r="2.6" fill="${TINTS[1]}"/><circle cx="12.5" cy="7" r="2.6" fill="${TINTS[1]}"/>`) },
  { text: '未提交', source: mark('<path d="M9 13C4.2 9.4 5.2 3.6 9 1C12.8 3.6 13.8 9.4 9 13Z" fill="#E0A83A"/>') },
  { text: '无新提交', source: mark(`<path d="M2 7H17" stroke="${TINTS[3]}" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="2 4.4"/>`) },
] as const
