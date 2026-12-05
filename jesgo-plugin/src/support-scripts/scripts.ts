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

// スクリプトのリスト
export const scriptList = [
  {
    group: '2025年症例腫瘍登録用CSV出力',
    scripts: [
      {
        name: '子宮頸がん',
        label: 'CC',
        script: JSON.parse(regCC as unknown as string)
      },
      {
        name: '子宮体がん',
        label: 'EM',
        script: JSON.parse(regEM as unknown as string)
      },
      {
        name: '卵巣がん',
        label: 'OV',
        script: JSON.parse(regOV as unknown as string)
      }
    ]
  },
  {
    group: '2023-2026年一括チェック',
    scripts: [
      {
        name: '子宮頸がん',
        label: 'CCcheck',
        script: JSON.parse(checkCC as unknown as string)
      },
      {
        name: '子宮体がん',
        label: 'EMcheck',
        script: JSON.parse(checkEM as unknown as string)
      },
      {
        name: '卵巣がん',
        label: 'OVcheck',
        script: JSON.parse(checkOV as unknown as string)
      },
      {
        name: '子宮肉腫',
        label: 'UScheck',
        script: JSON.parse(checkUS as unknown as string)
      },
      {
        name: '子宮腺肉腫',
        label: 'UAcheck',
        script: JSON.parse(checkUA as unknown as string)
      },
      {
        name: '絨毛性疾患',
        label: 'TDcheck',
        script: JSON.parse(checkTD as unknown as string)
      },
      {
        name: '外陰がん',
        label: 'VUCcheck',
        script: JSON.parse(checkVUC as unknown as string)
      },
      {
        name: '腟がん',
        label: 'VACcheck',
        script: JSON.parse(checkVAC as unknown as string)
      }
    ]
  }
]
