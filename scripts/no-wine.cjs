// Chỉ dùng khi đóng gói bản Windows trên Linux không có wine:
//   node -r ./scripts/no-wine.cjs node_modules/electron-builder/cli.js --win
// electron-builder có sẵn cách tách trình gỡ cài đặt không cần wine, nhưng chỉ bật trên macOS. Ở đây bật cho Linux.
if (process.platform === 'linux') require('../node_modules/app-builder-lib/out/util/macosVersion').isMacOsCatalina = () => true;
