/**
 * 公告配置
 * 用于在页面顶部展示全局公告信息
 */

export interface AnnouncementConfig {
  /** 是否启用公告 */
  enabled: boolean
  /** 公告唯一标识，用于localStorage记录关闭状态，修改id可让已关闭的用户重新看到公告 */
  id: string
  /** 公告消息的i18n key */
  message: {
    title: string
    content: string
  }
  /** 相关链接 */
  link?: {
    url: string
    text: string
  }
}

export const announcementConfig: AnnouncementConfig = {
  enabled: true,
  id: "v2.9.0",
  message: {
    title: "v2.9.0 更新公告",
    content: [
      "一、多步配方搜索",
      "一次搜索生成税前、税后两榜。副产物可以接着加工，不同分支还能共用原料。填入资金和原料可购数量，看看每天能做多久，整条路线和单做末步哪个更赚钱。",
      "",
      "二、公会分享",
      "搜索结果和配平后的蓝图都支持短配方码，旧码仍可导入。收到配方后，可以按自己的装配和行情重新计算。",
      "",
      "三、多步路线体检",
      "点击「模拟整批收益」查看利润波动和亏损概率。设定目标达标率后，还能比较不同利润区间所需的备料资金。",
      "",
      "四、测试版",
      "本项目基于 https://github.com/gcaxe/milkonomy 与 https://github.com/polokikiki/Milkonomy 二次开发。作为测试版，将专注新功能的实现。"
    ].join("\n")
  },
  link: {
    url: "https://gcaxe.github.io/milkonomy-test/#/changelog",
    text: "查看详情"
  }
}

const STORAGE_KEY = "announcement-dismissed-2026"

/**
 * 检查公告是否应该显示
 */
export function shouldShowAnnouncement(): boolean {
  if (!announcementConfig.enabled) return false
  const dismissed = localStorage.getItem(STORAGE_KEY)
  return dismissed !== announcementConfig.id
}

/**
 * 关闭/忽略公告
 */
export function dismissAnnouncement(): void {
  localStorage.setItem(STORAGE_KEY, announcementConfig.id)
}
