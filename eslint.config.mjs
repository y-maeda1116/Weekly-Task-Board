// security-base の共通設定（configs/eslint.config.base.mjs）に、このリポジトリの実行環境を足したもの。
import securityBase from './configs/eslint.config.base.mjs';
import globals from 'globals';

export default [
  ...securityBase,
  {
    ignores: [
      'test-results/',
      'playwright-report/',
      '.reports/',
      // TypeScript 7 は typescript-eslint の対応範囲外（peer typescript <6.1.0）のため、
      // .ts / .tsx は ESLint の対象にしない。型は tsgo / tsc、依存の脆弱性は npm audit が見る。
      '**/*.ts',
      '**/*.tsx',
    ],
  },
  {
    files: ['public/sw.js'],
    languageOptions: {
      sourceType: 'script',
      globals: { ...globals.serviceworker },
    },
  },
  {
    files: ['e2e/**/*.js', 'playwright.config.js'],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser },
    },
  },
];
