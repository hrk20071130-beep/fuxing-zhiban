const RehabRules = (() => {
  const symptoms = ['none', 'swelling', 'lock', 'fall', 'urgent'];
  const exercises = [
    { id: 'seated-flexion', description: '坐着时让小腿向后移动，使膝盖弯曲。', name: '坐姿屈膝', mode: 'count', target: 10 },
    { id: 'straight-leg-raise', description: '抬起整条腿，过程中保持膝盖伸直。', name: '直腿抬高', mode: 'count', target: 8 },
    { id: 'wall-hold', description: '背靠墙，保持屈髋屈膝的静止姿势。', name: '靠墙静蹲', mode: 'time', target: 20 },
    { id: 'ankle-pump', description: '交替将脚尖朝向小腿和远离小腿。', name: '踝泵放松', mode: 'time', target: 30 }
  ];
  const outcomes = {
    high: { label: '暂停训练', detail: '按演示规则，今天的训练入口已暂停。', items: [] },
    mid: { label: '简化演示', detail: '本次只展示第一个动作的计次流程。', items: exercises.slice(0, 1) },
    low: { label: '标准演示', detail: '本次依次展示四个动作的计次或计时流程。', items: exercises },
    pending: { label: '待评估', detail: '提交今日自评后生成演示计划。', items: [] }
  };
  function assess(pain, fatigue, symptom) {
    if (symptom === 'urgent') return { band: 'high', rule: '立即停止训练。如出现突发持续胸痛，或胸痛伴呼吸困难或濒晕，请联系当地急救服务。' };
    if (symptom !== 'none' || pain >= 7) {
      return { band: 'high', rule: symptom !== 'none' ? '选择了需关注的症状。请停止训练并联系医生或康复专业人员。' : '疼痛达到演示阈值 7 分。' };
    }
    if (pain >= 4 || fatigue >= 6) return { band: 'mid', rule: '疼痛达到 4 分或疲劳达到 6 分。' };
    return { band: 'low', rule: '疼痛低于 4 分、疲劳低于 6 分，且未选择需关注的症状。' };
  }
  return { exercises, outcomes, assess, symptoms };
})();
if (typeof module !== 'undefined') module.exports = RehabRules;
