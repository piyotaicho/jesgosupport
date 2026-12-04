const path = require('path')
const webpack = require('webpack')
const TerserPlugin = require('terser-webpack-plugin')
const WORKER_SOURCE_PLACEHOLDER = '__JESGO_RUNTIME_COMMON_WORKER_MODULE_SOURCE_BASE64__'
const TEMP_WORKER_ENTRY_NAME = '__runtime-common-worker-temp'

class InlineRuntimeCommonWorkerSourcePlugin {
  apply (compiler) {
    compiler.hooks.thisCompilation.tap('InlineRuntimeCommonWorkerSourcePlugin', compilation => {
      compilation.hooks.processAssets.tap(
        {
          name: 'InlineRuntimeCommonWorkerSourcePlugin',
          stage: webpack.Compilation.PROCESS_ASSETS_STAGE_OPTIMIZE
        },
        () => {
          const workerAssetName = `${TEMP_WORKER_ENTRY_NAME}.js`
          const workerAsset = compilation.getAsset(workerAssetName)
          if (!workerAsset) {
            throw new Error(`worker asset not found: ${workerAssetName}`)
          }

          const workerSource = workerAsset.source.source().toString()
          const embeddedSource = JSON.stringify(Buffer.from(workerSource, 'utf8').toString('base64'))

          for (const assetName of Object.keys(compilation.assets)) {
            if (!assetName.endsWith('.js') || assetName === workerAssetName) {
              continue
            }
            const asset = compilation.getAsset(assetName)
            if (!asset) continue
            const original = asset.source.source().toString()
            if (!original.includes(WORKER_SOURCE_PLACEHOLDER)) {
              continue
            }

            const replaced = original.replace(
              new RegExp(`const\\s+runtimeCommonWorkerModuleSourceBase64\\s*=\\s*['"]${WORKER_SOURCE_PLACEHOLDER}['"]`),
              `const runtimeCommonWorkerModuleSourceBase64 = ${embeddedSource}`
            )
            if (replaced !== original) {
              compilation.updateAsset(assetName, new webpack.sources.RawSource(replaced))
            }
          }

          compilation.deleteAsset(workerAssetName)
        }
      )
    })
  }
}

module.exports = (_env, argv = {}) => {
  const isProduction = argv.mode === 'production'

  return {
    mode: isProduction ? 'production' : 'development',
    devtool: false,
    entry: {
    'jesgo-supporttool-runtime': './jesgo-plugin/src/jesgo-support-runtime.ts',
    'jesgo-supporttool-runtime-for-singlecase': './jesgo-plugin/src/jesgo-support-runtime-for-single.ts',
    'GOCCcheck-single': './jesgo-plugin/src/GOCCcheck.ts',
    'GOEMcheck-single': './jesgo-plugin/src/GOEMcheck.ts',
    'GOOVcheck-single': './jesgo-plugin/src/GOOVcheck.ts',
    'GOTDcheck-single': './jesgo-plugin/src/GOTDcheck.ts',
    'GOUAcheck-single': './jesgo-plugin/src/GOUAcheck.ts',
    'GOUScheck-single': './jesgo-plugin/src/GOUScheck.ts',
    'GOVACcheck-single': './jesgo-plugin/src/GOVACcheck.ts',
    'GOVUCcheck-single': './jesgo-plugin/src/GOVUCcheck.ts',
    // 単純書き出しプラグイン
    'jesgo-exporter': './jesgo-plugin/src/jesgo-exporter.ts',
    'jesgo-single-exporter': './jesgo-plugin/src/jesgo-exporter-single.ts',
    // 腫瘍登録番号の取込みプラグイン
    'import-go-ids': './jesgo-plugin/src/import-jsog-ids.ts',
    // joed書き出しプラグイン
    'export-to-joed': './jesgo-plugin/src/export-to-joed.ts',
    [TEMP_WORKER_ENTRY_NAME]: './src/utils/processorWorker.ts'
    },
    module: {
      rules: [
      {
        test: /\.ts$/,
        use: {
          loader: 'ts-loader',
          options: {
            configFile: 'jesgo-plugin/tsconfig.json'
          }
        }
      },
      {
        test: /\.js$/,
        use: {
          loader: 'babel-loader',
          options: {
            presets: [
              [
                '@babel/preset-env',
                {
                  modules: 'commonjs',
                  targets: {
                    node: 13
                  }
                }
              ]
            ]

          }
        },
        exclude: /node_modules/
      },
      {
        test: /\.json$/i,
        type: 'javascript/auto',
        use: {
          loader: 'json-loader',
          options: {
            json: 'string'
          }
          // ,
          // options: {
          //   esModule: false
          // }
        },
        exclude: /node_modules/
      },
      {
        test: /\.html$/i,
        use: {
          loader: 'raw-loader',
          options: {
            esModule: false
          }
        },
        exclude: /node_modules/
      }
      ]
    },
    resolve: {
      extensions: [
        '.js', '.ts', '.json', '.html'
      ]
    },
    plugins: [
      new webpack.DefinePlugin({
        __sourceFileName: (pathdata) => JSON.stringify(path.basename(pathdata))
      }),
      new InlineRuntimeCommonWorkerSourcePlugin()
    ],
    experiments: {
      outputModule: true
    },
    performance: {
      maxAssetSize: 1000000, // 500KB
      maxEntrypointSize: 2000000, // 1MB
    },
    optimization: {
      splitChunks: false,
      runtimeChunk: false,
      minimize: isProduction,
      minimizer: isProduction
        ? [
            new TerserPlugin({
              extractComments: false,
              terserOptions: {
                ecma: 2020,
                module: true,
                compress: {
                  passes: 3,
                  toplevel: true,
                  drop_debugger: true,
                  pure_getters: true
                },
                mangle: {
                  toplevel: true
                },
                format: {
                  comments: false
                }
              }
            })
          ]
        : [],
      usedExports: isProduction,
      sideEffects: isProduction,
      concatenateModules: isProduction,
      mangleExports: isProduction ? 'size' : false,
      innerGraph: isProduction
    },
    output: {
      library: {
        type: 'module'
      },
      chunkLoading: 'import',
      workerChunkLoading: 'import',
      clean: true,
      filename: '[name].js',
      path: path.resolve(__dirname, 'dist')
    }
  }
}
