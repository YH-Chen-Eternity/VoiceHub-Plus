/**
 * 年度报告分享卡片的文案。
 *
 * 服务端渲染卡片时只需要这一段文案，单独成文件可避免 server bundle 拉入整份前端语言包。
 * zh-CN.ts 与 en-US.ts 的 yearReview.card 均从这里取值，两处结构保持一致。
 */

export interface YearReviewCardText {
  titlePersonal: (year: number) => string
  titleSystem: (year: number) => string
  headlinePersonal: string
  headlineSystem: string
  unitRequests: string
  unitSubmissions: string
  played: string
  playedRate: string
  votesCast: string
  likesReceived: string
  activeDays: string
  longestStreak: string
  topArtist: string
  topPlatform: string
  newUsers: string
  activeUsers: string
  totalVotes: string
  communityPosts: string
  footer: string
}

export const yearReviewCardZhCN: YearReviewCardText = {
  titlePersonal: (year: number) => `${year} 年度点歌报告`,
  titleSystem: (year: number) => `${year} 年度报告`,
  headlinePersonal: '这一年你一共点了',
  headlineSystem: '这一年全站收到',
  unitRequests: '次点歌',
  unitSubmissions: '次投稿',
  played: '已播出',
  playedRate: '播出率',
  votesCast: '投出票数',
  likesReceived: '收到点赞',
  activeDays: '点歌天数',
  longestStreak: '最长连续',
  topArtist: '年度歌手',
  topPlatform: '主力平台',
  newUsers: '新增用户',
  activeUsers: '活跃用户',
  totalVotes: '总投票',
  communityPosts: '社区帖子',
  footer: '扫码查看完整报告'
}

export const yearReviewCardEnUS: YearReviewCardText = {
  titlePersonal: (year: number) => `${year} Song Request Report`,
  titleSystem: (year: number) => `${year} Annual Report`,
  headlinePersonal: 'You requested',
  headlineSystem: 'The station received',
  unitRequests: 'songs',
  unitSubmissions: 'submissions',
  played: 'Played',
  playedRate: 'Played rate',
  votesCast: 'Votes cast',
  likesReceived: 'Likes received',
  activeDays: 'Active days',
  longestStreak: 'Longest streak',
  topArtist: 'Top artist',
  topPlatform: 'Top platform',
  newUsers: 'New users',
  activeUsers: 'Active users',
  totalVotes: 'Total votes',
  communityPosts: 'Posts',
  footer: 'Scan for the full report'
}
