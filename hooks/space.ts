/**
 * 大面板的间距只用这几档，越相关的越近：
 * tight 是图标和它的文字，item 是一行里的各项，block 是不同的分组之间。
 * 名字对应的大小由各界面自己定，桌面端约为 4、8、16 像素。
 */
export const GAP = { tight: 'xs', item: 'sm', block: 'lg' } as const

/** 说明文字一行占的高度（格）；行距都由它决定，不再单独加间隔 */
export const ROW = 1
/** 分支名、页签这类标题行的高度（格） */
export const TITLE_ROW = 1.5
/** 枝干图里一个分支占的高度（格），桌面端 60 像素，和 limbs.ts 里的一致 */
export const LIMB_ROWS = 3
/** 细线、选中线和进度条的粗细（格），桌面端约 1、2、4 像素 */
export const LINE = { thin: 0.05, bold: 0.1, bar: 0.2 } as const
/** 竖线的粗细按字宽算，桌面端约 2 像素 */
export const SIDE_LINE = 0.25
