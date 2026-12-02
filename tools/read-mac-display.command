#!/bin/zsh
# 从 macOS 读取内置屏幕的亮度信息。此工具只在本机运行。
# zsh read-mac-display.command --json    将 JSON 打印到终端
# zsh read-mac-display.command           读取后在默认浏览器打开小夜灯
# zsh read-mac-display.command --link    输出带本次读数的网页链接
set -eu

if [[ ! -x /usr/libexec/corebrightnessdiag ]]; then
  print -u2 '当前 macOS 没有提供内置屏幕亮度诊断工具。'
  exit 1
fi

model_identifier=$(/usr/sbin/sysctl -n hw.model 2>/dev/null || true)
profile=$(NOCTILUME_MODEL="$model_identifier" /usr/bin/osascript -l JavaScript <<'JXA'
ObjC.import('Foundation');

const diagnostic = $.NSTask.alloc.init;
diagnostic.launchPath = '/usr/libexec/corebrightnessdiag';
diagnostic.arguments = ['status-info'];
const pipe = $.NSPipe.pipe;
diagnostic.standardOutput = pipe;
diagnostic.standardError = $.NSFileHandle.fileHandleWithNullDevice;
diagnostic.launch;
const raw = pipe.fileHandleForReading.readDataToEndOfFile;
diagnostic.waitUntilExit;
if (diagnostic.terminationStatus !== 0) throw Error('macOS 无法读取屏幕亮度诊断信息。');

// 诊断命令还会附带文本报告。仅读取第一份 plist，原始诊断不写入磁盘。
const text = ObjC.unwrap($.NSString.alloc.initWithDataEncoding(raw, $.NSUTF8StringEncoding));
const start = text.indexOf('<?xml');
const end = text.indexOf('</plist>', start);
if (start < 0 || end < 0) throw Error('当前 macOS 未返回可识别的屏幕亮度报告。');
const xml = $(text.slice(start, end + 8)).dataUsingEncoding($.NSUTF8StringEncoding);
const root = $.NSPropertyListSerialization.propertyListWithDataOptionsFormatError(xml, 0, null, null);
const screens = root.objectForKey('CBDisplays');
if (!screens || screens.isNil()) throw Error('macOS 没有提供可读取的屏幕报告。');

const records = ObjC.deepUnwrap(screens);
const builtIn = Object.keys(records).map(key => records[key]).filter(record =>
  record.Display && (record.Display.DisplayServicesIsBuiltInDisplay === true ||
    (record.BrightnessControlCapabilities || {}).BuiltIn === true)
);
if (builtIn.length !== 1) throw Error('未能唯一识别内置屏幕。外接屏幕请使用网页检测或手动输入。');

const display = builtIn[0].Display;
const caps = builtIn[0].BrightnessControlCapabilities || {};
const edr = display.EDRState || {};
const profile = {
  type: 'noctilume-display-v1',
  label: 'Mac 内置显示屏',
  capturedAt: new Date().toISOString()
};
// hw.model 是同款 Mac 共用的机型标识符。
const modelIdentifier = ObjC.unwrap($.NSProcessInfo.processInfo.environment.objectForKey('NOCTILUME_MODEL'));
if (/^[A-Za-z]+\d+,\d+$/.test(modelIdentifier)) profile.modelIdentifier = modelIdentifier;
function positive(value) {
  return typeof value === 'number' && isFinite(value) && value > 0;
}
function include(name, value) {
  if (positive(value)) profile[name] = Math.round(value * 1000) / 1000;
}
const systemNits = display.NitsPhysical;
const linear = display.DisplayServicesLinearBrightness;
const linearNits = positive(linear) && positive(caps.MaxNits) ? linear * caps.MaxNits : 0;
// EDR 已经工作时，物理亮度可能包含额外余量。优先使用能与线性 SDR 基准对上的值。
const agrees = positive(linearNits) && Math.abs(systemNits - linearNits) < Math.max(1, linearNits * 0.02);
if (positive(systemNits) && (edr.Headroom === 1 || agrees)) {
  include('referenceWhiteNits', systemNits);
  profile.referenceWhiteMethod = 'system';
} else if (positive(linearNits)) {
  include('referenceWhiteNits', linearNits);
  profile.referenceWhiteMethod = 'estimated';
}
include('availableHeadroom', edr.AvailableHeadroom);
include('potentialHeadroom', caps.EDRPotentialHeadroom);
include('peakNits', caps.MaxNitsEDR);
// 系统在当前显示模式下报告的 SDR 上限，与当前白场估算分别记录。
include('sdrMaxNits', caps.MaxNits);
if (!profile.referenceWhiteNits && !profile.availableHeadroom && !profile.potentialHeadroom && !profile.peakNits && !profile.sdrMaxNits) {
  throw Error('系统未报告可用的白场亮度或 HDR 能力。');
}
JSON.stringify(profile, null, 2);
JXA
)

case "${1:---open}" in
  --json) print -r -- "$profile" ;;
  --link|--open)
    # URL 片段只供浏览器读取，不出现在 GitHub Pages 的 HTTP 请求中。
    encoded=$(print -rn -- "$profile" | /usr/bin/base64 | /usr/bin/tr '/+' '_-' | /usr/bin/tr -d '=[:space:]')
    url="https://thesatchel.github.io/noctilume/#mac=$encoded"
    if [[ "${1:---open}" == '--link' ]]; then
      print -r -- "$url"
    else
      /usr/bin/open "$url"
    fi ;;
  *) print -u2 '用法：zsh read-mac-display.command [--open|--link|--json]'; exit 2 ;;
esac
