// wrbpackを利用したcommonJS moduleでjson-loaderなどを
// 利用すると正常に処理できない問題に対処するラッパーモジュール
// カスタムローダー build/json-string-loader.cjs を利用すると文字列として読み込まれる
import regCC from './2025年子宮頸がん腫瘍登録.json'
import regEM from './2025年子宮体がん腫瘍登録.json'
import regOV from './2025年卵巣がん腫瘍登録.json'
import checkCC from './子宮頸がん登録確認 (2023-2026).json'
import checkEM from './子宮体がん登録確認 (2023-2026).json'
import checkOV from './卵巣がん登録確認 (2023-2026).json'
import checkUS from './子宮肉腫LC.json'
import checkUA from './子宮腺肉腫LC.json'
import checkTD from './絨毛性疾患LC.json'
import checkVUC from './外陰がんLC.json'
import checkVAC from './腟がんLC.json'

// 変換用スクリプト
export const scriptCC = JSON.parse(regCC as unknown as string)
export const scriptEM = JSON.parse(regEM as unknown as string)
export const scriptOV = JSON.parse(regOV as unknown as string)

// 検証用スクリプト
export const scriptCheckCC = JSON.parse(checkCC as unknown as string)
export const scriptCheckEM = JSON.parse(checkEM as unknown as string)
export const scriptCheckOV = JSON.parse(checkOV as unknown as string)
export const scriptCheckUS = JSON.parse(checkUS as unknown as string)
export const scriptCheckUA = JSON.parse(checkUA as unknown as string)
export const scriptCheckTD = JSON.parse(checkTD as unknown as string)
export const scriptCheckVUC = JSON.parse(checkVUC as unknown as string)
export const scriptCheckVAC = JSON.parse(checkVAC as unknown as string)
