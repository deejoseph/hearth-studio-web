import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatAttendanceDuration } from '../src/ui/classAttendance.js';
import { makeClassApi } from '../src/net/classroom.js';
import { setLanguage, translateText } from '../src/i18n.js';

afterEach(() => {
  vi.unstubAllGlobals();
  setLanguage('zh', { persist: false });
});

describe('课堂出勤', () => {
  it('把秒数显示成小时、分钟和秒，并处理坏值', () => {
    setLanguage('en', { persist: false });
    expect(formatAttendanceDuration(0)).toBe('0 s');
    expect(formatAttendanceDuration(65)).toBe('1 min 5 s');
    expect(formatAttendanceDuration(3661)).toBe('1 h 1 min');
    expect(formatAttendanceDuration(-5)).toBe('0 s');
    expect(formatAttendanceDuration('bad')).toBe('0 s');
  });

  it('出勤接口只带课堂码，不把出勤塞进棋盘事件请求', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true, attendance: [] }) });
    const api = makeClassApi({ fetchImpl });
    await api.attendance('12 34');
    expect(fetchImpl).toHaveBeenCalledWith(
      '/api/v1/chess_class_attendance.php?code=12%2034',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('出勤文案与双语格式没有中文残留', () => {
    setLanguage('en', { persist: false });
    for (const text of [
      '出勤记录', '刷新出勤', '关闭出勤', '正在刷新…', '正在读取出勤记录…',
      '还没有出勤记录。学生进入课堂后，这里会显示加入和离开时间。',
      '时长按实际进出记录累计；旧课堂没有的历史不会补造。',
      '进场次数', '累计停留', '首次加入', '最近加入', '最近离开', '本次加入', '在线', '已离线',
    ]) {
      expect(translateText(text), text).not.toMatch(/[\u3400-\u9fff]/);
    }
  });
});
