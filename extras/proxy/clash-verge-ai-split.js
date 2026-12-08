// Clash Verge / Clash Verge Rev 全局扩展脚本 (Global Merge Script)
// 用途：将 OpenAI/Codex 与 Google/Gemini/Antigravity 流量拆分为两个独立策略组，
// 解决部分机场节点对 GPT 与 Gemini 支持互斥的问题。
//
// 使用方法：
// 1. 打开 Clash Verge -> 左侧「订阅 (Profiles)」
// 2. 右键「全局扩展脚本 (Global Extend Script)」-> 编辑，将本文件全部内容粘贴进去并保存
// 3. 确保勾选启用「全局扩展脚本」，刷新当前订阅
// 4. 在「代理 (Proxies)」页面中：
//    - 为「🤖 OpenAI / Codex」选择支持 GPT 的节点
//    - 为「✨ Gemini / Antigravity」选择支持 Gemini / Antigravity 的节点
// 共享登录域也随服务分流：auth0.com 走 OpenAI 组，accounts.google.com 和 oauth2.googleapis.com 走 Gemini 组。

const OPENAI_GROUP = "🤖 OpenAI / Codex";
const GEMINI_GROUP = "✨ Gemini / Antigravity";

function main(config, profileName) {
  if (!config || typeof config !== "object") {
    return config;
  }

  config["proxy-groups"] = Array.isArray(config["proxy-groups"]) ? config["proxy-groups"] : [];
  config["rules"] = Array.isArray(config["rules"]) ? config["rules"] : [];

  // 收集订阅中的全部可用节点名
  const allProxyNames = Array.isArray(config.proxies)
    ? config.proxies.map((p) => p && p.name).filter(Boolean)
    : [];

  // 收集订阅中的 proxy-providers（若订阅使用 provider 方式下发节点）
  const providerNames =
    config["proxy-providers"] && typeof config["proxy-providers"] === "object"
      ? Object.keys(config["proxy-providers"])
      : [];

  // 兜底：若订阅既没 inline proxies 也没 providers，则引用现有策略组
  const existingGroupNames = config["proxy-groups"]
    .map((g) => g && g.name)
    .filter((n) => n && n !== OPENAI_GROUP && n !== GEMINI_GROUP);

  function buildSelectGroup(name) {
    const group = {
      name,
      type: "select",
      proxies: allProxyNames.length > 0 ? [...allProxyNames, "DIRECT"] : [...existingGroupNames, "DIRECT"],
    };
    if (providerNames.length > 0) {
      group.use = [...providerNames];
    }
    return group;
  }

  // 避免重复添加同名策略组，同时把两个策略组置顶方便手动切换
  config["proxy-groups"] = config["proxy-groups"].filter(
    (g) => g && g.name !== OPENAI_GROUP && g.name !== GEMINI_GROUP
  );
  config["proxy-groups"].unshift(buildSelectGroup(OPENAI_GROUP), buildSelectGroup(GEMINI_GROUP));

  // 前置高优先级规则
  const customRules = [
    // 本地回环和本地 API 网关强制直连
    "DOMAIN,localhost,DIRECT",
    "IP-CIDR,127.0.0.0/8,DIRECT,no-resolve",
    "IP-CIDR6,::1/128,DIRECT,no-resolve",

    // ===== OpenAI / ChatGPT / Codex 规则 =====
    `DOMAIN-SUFFIX,openai.com,${OPENAI_GROUP}`,
    `DOMAIN-SUFFIX,chatgpt.com,${OPENAI_GROUP}`,
    `DOMAIN-SUFFIX,oaistatic.com,${OPENAI_GROUP}`,
    `DOMAIN-SUFFIX,oaiusercontent.com,${OPENAI_GROUP}`,
    `DOMAIN-SUFFIX,ai.com,${OPENAI_GROUP}`,
    `DOMAIN-SUFFIX,auth0.com,${OPENAI_GROUP}`,
    `DOMAIN-SUFFIX,identrust.com,${OPENAI_GROUP}`,
    `DOMAIN-SUFFIX,intercom.io,${OPENAI_GROUP}`,
    `DOMAIN-SUFFIX,intercomcdn.com,${OPENAI_GROUP}`,
    `DOMAIN-SUFFIX,featuregates.org,${OPENAI_GROUP}`,
    `DOMAIN-SUFFIX,statsigapi.net,${OPENAI_GROUP}`,
    `DOMAIN-KEYWORD,openai,${OPENAI_GROUP}`,
    `DOMAIN-KEYWORD,chatgpt,${OPENAI_GROUP}`,

    // ===== Google / Gemini / Antigravity / Cloud Code 规则 =====
    `DOMAIN-SUFFIX,antigravity.google,${GEMINI_GROUP}`,
    `DOMAIN-SUFFIX,antigravity-pa.googleapis.com,${GEMINI_GROUP}`,
    `DOMAIN-SUFFIX,daily-cloudcode-pa.sandbox.googleapis.com,${GEMINI_GROUP}`,
    `DOMAIN-SUFFIX,cloudcode-pa.googleapis.com,${GEMINI_GROUP}`,
    `DOMAIN-SUFFIX,generativelanguage.googleapis.com,${GEMINI_GROUP}`,
    `DOMAIN-SUFFIX,aiplatform.googleapis.com,${GEMINI_GROUP}`,
    `DOMAIN-SUFFIX,aisandbox-pa.googleapis.com,${GEMINI_GROUP}`,
    `DOMAIN-SUFFIX,alkalimakersuite-pa.clients6.google.com,${GEMINI_GROUP}`,
    `DOMAIN-SUFFIX,geller-pa.googleapis.com,${GEMINI_GROUP}`,
    `DOMAIN-SUFFIX,proactivebackend-pa.googleapis.com,${GEMINI_GROUP}`,
    `DOMAIN-SUFFIX,gemini.google.com,${GEMINI_GROUP}`,
    `DOMAIN-SUFFIX,aistudio.google.com,${GEMINI_GROUP}`,
    `DOMAIN-SUFFIX,makersuite.google.com,${GEMINI_GROUP}`,
    `DOMAIN-SUFFIX,labs.google,${GEMINI_GROUP}`,
    `DOMAIN-SUFFIX,jules.google.com,${GEMINI_GROUP}`,
    `DOMAIN-SUFFIX,notebooklm.google.com,${GEMINI_GROUP}`,
    `DOMAIN-SUFFIX,deepmind.com,${GEMINI_GROUP}`,
    `DOMAIN-SUFFIX,deepmind.google,${GEMINI_GROUP}`,
    `DOMAIN-SUFFIX,bard.google.com,${GEMINI_GROUP}`,
    `DOMAIN-SUFFIX,oauth2.googleapis.com,${GEMINI_GROUP}`,
    `DOMAIN-SUFFIX,accounts.google.com,${GEMINI_GROUP}`,
    `DOMAIN-KEYWORD,antigravity,${GEMINI_GROUP}`,
    `DOMAIN-KEYWORD,cloudcode,${GEMINI_GROUP}`,
    `DOMAIN-KEYWORD,gemini,${GEMINI_GROUP}`,
  ];

  // 去重后插入到规则列表最前面
  const existingSet = new Set(config.rules);
  const toPrepend = customRules.filter((r) => !existingSet.has(r));
  config.rules.unshift(...toPrepend);

  return config;
}
