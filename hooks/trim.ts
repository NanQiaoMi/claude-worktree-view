import { TINTS } from './graph'

export const METER = { width: 86, height: 8 }

export type Reach = { behind: number; ahead: number }
/** 落后（向左）与领先（向右）的圆头进度条，数值是 0 到 100；从 from 的长度滑到现在的长度。 */
export function meterSvg({ behind, ahead }: Reach, from: Reach = { behind: 0, ahead: 0 }): string {
  const half = METER.width / 2 - 1.5
  const longOf = (size: number) => size === 0 ? 0 : Math.max(5, (half * size) / 100)
  const bar = (size: number, was: number, isLeft: boolean) => {
    const at = isLeft ? 0 : METER.width - half
    const startOf = (long: number) => (isLeft ? half - long : at).toFixed(1)
    const long = longOf(size)
    const old = longOf(was)
    return `<rect x="${at}" y="1.5" width="${half}" height="5" rx="2.5" fill="#8a8a85" opacity=".24"/>`
      + (long + old > 0 ? `<rect class="${isLeft ? 'l' : 'g'}" style="--w:${old.toFixed(1)}px;--x:${startOf(old)}px" x="${startOf(long)}" y="1.5" width="${long.toFixed(1)}" height="5" rx="2.5" fill="${isLeft ? '#8a8a85' : 'url(#a)'}"/>` : '')
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${METER.width}" height="${METER.height}" viewBox="0 0 ${METER.width} ${METER.height}"><style>.l,.g{animation:g .7s cubic-bezier(.2,.7,.2,1)}@keyframes g{0%{x:var(--x);width:var(--w)}}@media(prefers-reduced-motion:reduce){.l,.g{animation:none}}</style><linearGradient id="a"><stop stop-color="#3f9a5c"/><stop offset="1" stop-color="#6cc088"/></linearGradient>${bar(behind, from.behind, true)}${bar(ahead, from.ahead, false)}</svg>`
}

const mark = (inside: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="14" viewBox="0 0 18 14">${inside}</svg>`

/** 图例：小图形配短词 */
export const LEGEND = [
  { text: '领先', source: mark(`<path d="M1 7H17" stroke="${TINTS[1]}" stroke-width="2.2" stroke-linecap="round"/><circle cx="6" cy="7" r="2.6" fill="${TINTS[1]}"/><circle cx="12.5" cy="7" r="2.6" fill="${TINTS[1]}"/>`) },
  { text: '未提交', source: mark('<path d="M9 13C4.2 9.4 5.2 3.6 9 1C12.8 3.6 13.8 9.4 9 13Z" fill="#E0A83A"/>') },
  { text: '无新提交', source: mark(`<path d="M2 7H17" stroke="${TINTS[3]}" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="2 4.4"/>`) },
] as const

/** 圆点和上方枝条图的主干在同一条竖线上，高度正好是一行 */
export const EVENT = { width: 26, height: 20 }
const EVENT_TINTS = { edit: '#D9A441', commit: '#4FAE6E', move: '#8a8a85', switch: TINTS[0], added: '#4FAE6E', removed: '#D9534F', pull: TINTS[0] }
/** 「最近活动」左侧的时间线；刚发生的一条会闪一下。at 让每条的图各不相同。 */
export function eventSvg(kind: keyof typeof EVENT_TINTS, at: number, isFirst: boolean, isLast: boolean, isNew: boolean): string {
  const color = EVENT_TINTS[kind]
  const line = isFirst && isLast ? '' : `<path d="M13 ${isFirst ? 10 : 0}V${isLast ? 10 : 20}" stroke="#8a8a85" stroke-opacity=".35" stroke-width="1.2"/>`
  const flash = isNew ? `<style>.n,.o{transform-origin:13px 10px;animation:n .45s cubic-bezier(.3,1.6,.5,1)}.o{opacity:0;animation:o 1s ease-out 2}@keyframes n{0%{transform:scale(0)}}@keyframes o{0%{transform:scale(1);opacity:.7}100%{transform:scale(2);opacity:0}}@media(prefers-reduced-motion:reduce){.n,.o{animation:none}}</style><circle class="o" cx="13" cy="10" r="3" fill="${color}"/>` : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${EVENT.width}" height="${EVENT.height}" viewBox="0 0 ${EVENT.width} ${EVENT.height}" data-at="${at}">${line}${flash}<circle class="n" cx="13" cy="10" r="3" fill="${color}"/></svg>`
}

/** 展开箭头：展开时转到朝下；靠右画，和页眉图标的右边缘对齐 */
export const arrowSvg = (isOpen: boolean) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><style>.a{transform-origin:11px 8px;${isOpen ? 'transform:rotate(90deg);animation:a .22s ease-out' : ''}}@keyframes a{0%{transform:rotate(0)}}@media(prefers-reduced-motion:reduce){.a{animation:none}}</style><path class="a" d="M9 3.8L13.2 8L9 12.2" fill="none" stroke="#8A8A85" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`
