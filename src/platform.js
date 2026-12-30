const platform = globalThis.navigator?.platform ?? ''

export const isWindows = /^Win/u.test(platform)
export const hasNativeFolderPicker = isWindows || /^Mac/u.test(platform)
export const fileManager = isWindows ? 'Проводнике' : 'Finder'
export const recycleBin = isWindows ? 'Корзину' : 'Корзину macOS'
