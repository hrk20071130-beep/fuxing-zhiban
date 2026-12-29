// Read-only observer of B. No independent thresholds, raw landmarks or extra samples.
import { kneeConfig } from './knee-assessment.mjs?v=2.1.0';

export function createKneeFeedback() {
  const tally = { short:0, signal:0, interrupted:0, unfinished:0 };
  let pending = false;
  let note = '';
  function interrupt(reason='interrupted') {
    if (pending) tally[reason]++;
    pending = false;
    note = '';
  }
  function sample(frame) {
    if (!Number.isFinite(frame.value)) {
      if (pending) {
        tally.signal++;
        note = '追踪中断，上一个周期未计次。';
      }
      pending = false;
      return {step:0, text:note + (frame.code==='setup' ? '正在建立坐姿参考。' : '读数暂停，恢复后重新校准。')};
    }
    if (frame.rep) {
      pending = false;
      note = '已完成回位，记录一次。';
    } else if (frame.phase==='REST') {
      if (pending) {
        tally.short++;
        note = '幅度未达到 '+kneeConfig.minExcursionDeg+'° 的计次条件，不计次。无需为计次加大幅度。';
      }
      pending = false;
    } else if (frame.cycleId != null) {
      pending = true;
      note = '';
      if (frame.phase==='RETURNING') return {step:3,text:'正在回位，回到参考位置并稳定后才会计次。'};
      return {step:2,text:frame.phase==='PEAK' ? '已到达当前峰值，等待回位。' : '已识别伸展，尚未完成回位。'};
    }
    return {step:1,text:note || '坐姿参考已建立。'};
  }
  return {sample,interrupt,tally};
}

export function describeAttempts(tally) {
  if (!tally) return '';
  const items = [['short','幅度不足'],['signal','追踪中断'],['interrupted','暂停或重建参考'],['unfinished','结束时未回位']];
  const parts = items.filter(([key])=>tally[key]>0).map(([key,label])=>label+' '+tally[key]+' 次');
  return parts.length ? '未计入的已启动周期：'+parts.join('，')+'。' : '';
}
