/**
 * 年度报告数据契约（前后端共用）。
 *
 * 服务端只返回事实（数值、键、原始曲风名），所有文案由前端按当前语言从
 * app/utils/locale 的 yearReview / admin.yearReview 词典渲染，避免服务端写死中文。
 * 时间一律给北京时间的数值分量或 formatDateTime() 生成的字符串，前端直接渲染。
 */

/** 报告年份范围：下限为首条投稿所在年份，上限为北京当前年 */
export interface YearReviewRange {
  minYear: number
  maxYear: number
}

/** 北京日期分量，前端按语言拼「1 月 29 日」 */
export interface MonthDay {
  month: number
  day: number
}

export interface YearReviewSongRef {
  title: string
  artist: string
  /** songs.cover 原值；前端用 getCover*Url 收敛尺寸 */
  cover: string | null
}

/** 歌手标注：top=年度歌手；new=本年新上榜；fading=上年在榜本年减少 */
export type YearReviewArtistTag = 'top' | 'new' | 'fading'

export interface YearReviewArtist {
  name: string
  /** 本年该歌手投稿数 */
  count: number
  tag: YearReviewArtistTag | null
  /** 该歌手投稿中得票最高的一首歌的封面 */
  cover: string | null
}

export interface YearReviewTopSong extends YearReviewSongRef {
  /** 得票数 */
  votes: number
  played: boolean
}

export interface YearReviewPlatform {
  /** songs.musicPlatform 原值；未知平台归 other */
  key: string
  value: number
  /** 占比（0-100 整数） */
  percent: number
}

export type YearReviewSeasonKey = 'spring' | 'summer' | 'autumn' | 'winter'

export interface YearReviewSeason {
  key: YearReviewSeasonKey
  value: number
  /** 占比（0-100 整数） */
  percent: number
  /** 本年占比最高的季节 */
  isTop: boolean
}

export interface YearReviewGenreShare {
  /** 曲风一级分类名，取自 SongTypeCache */
  name: string
  /** 占比（0-100 整数） */
  percent: number
}

/** 投稿时段：lateNight=22-05，morning=05-11，noon=11-17，evening=17-22 */
export type YearReviewPeriodKey = 'lateNight' | 'morning' | 'noon' | 'evening'

/** 音乐性格底色的素材：由曲风占比与年度歌手推出，文案在前端按曲风映射 */
export interface YearReviewSoul {
  /** 占比最高的曲风；本年投稿全部解析不出曲风时为 null */
  genre: string | null
  /** 命中该曲风的投稿数 */
  genreCount: number
  /** 年度歌手，无投稿时为 null */
  topArtist: string | null
  /** 曲风占比，按占比降序 */
  genres: YearReviewGenreShare[]
  /** 曲风解析覆盖率（0-100）；0 表示全部无法解析 */
  resolvedPercent: number
}

/** 个人年度报告 */
export interface PersonalYearReview {
  year: number
  range: YearReviewRange
  /** 本年无任何投稿与投票 */
  empty: boolean
  siteTitle: string
  user: {
    name: string
    avatar: string | null
  }
  /** 统计截止的北京日期 */
  asOf: MonthDay
  totals: {
    requests: number
    played: number
    votes: number
    /** 投稿收到的赞 */
    likesReceived: number
  }
  /** 年度第一首歌 */
  firstSong: (YearReviewSongRef & { requestedAt: string }) | null
  /** 年度歌手，最多 10 条，按投稿数降序 */
  topArtists: YearReviewArtist[]
  /** 年度歌曲，最多 10 条，按得票降序 */
  topSongs: YearReviewTopSong[]
  /** 12 个月投稿数，下标 0 为 1 月 */
  months: number[]
  /** 12 个月各自的投稿最多歌手；该月无投稿时为空串 */
  monthArtists: string[]
  seasons: YearReviewSeason[]
  platforms: YearReviewPlatform[]
  /** 主力平台 key，前端据此渲染「点歌天气」 */
  weatherKey: string
  /** 等待最久的一首：从投稿到播出 */
  wait: {
    days: number
    song: YearReviewSongRef
    /** 同一首歌同期投稿的其他用户数 */
    companions: number
    /** 本年已播出投稿的等待天数中位数；无已播出投稿时为 null */
    medianDays: number | null
  } | null
  activity: {
    /** 点歌天数（北京日期去重） */
    days: number
    /** 最长连续点歌天数 */
    streak: number
    /** 点歌天数超过全站百分之多少的用户；样本不足时为 null */
    percentile: number | null
  }
  /** 最晚投稿时刻：库里没有播放记录，口径为投稿而非收听 */
  lateNight: {
    /** 夜间时段投稿天数 */
    days: number
    month: number
    day: number
    hour: number
    minute: number
    song: YearReviewSongRef
    /** 同一北京日期内也在夜间投稿的其他用户数 */
    companions: number
  } | null
  keyword: {
    periodKey: YearReviewPeriodKey
    /** 该时段投稿数 */
    count: number
  }
  soul: YearReviewSoul
}

export interface NamedValue {
  name: string
  value: number
}

export interface SystemTopSong {
  title: string
  artist: string
  cover: string | null
  votes: number
  replays: number
}

export interface SystemSemesterRow {
  name: string
  requests: number
  played: number
  /** 播出率（0-100 整数） */
  playedRate: number
}

/** 上年同期关键指标，用于同比；上年无数据时为 null */
export interface SystemPrevYear {
  requests: number
  played: number
  newUsers: number
  votes: number
}

/** 系统年度报告（仅业务指标，不含安全与运维） */
export interface SystemYearReview {
  year: number
  range: YearReviewRange
  empty: boolean
  siteTitle: string
  asOf: MonthDay
  songs: {
    total: number
    played: number
    /** 待播出 */
    pending: number
    /** 播出率（0-100 整数） */
    playedRate: number
    /** 日均投稿，保留一位小数 */
    dailyAverage: number
    /** 投稿峰值日 */
    peakDay: (MonthDay & { value: number }) | null
  }
  /** 12 个月投稿与播出数，下标 0 为 1 月 */
  months: {
    requests: number[]
    played: number[]
  }
  users: {
    total: number
    newUsers: number
    activeUsers: number
    byGrade: NamedValue[]
  }
  votes: {
    total: number
    voters: number
    /** 最高票歌曲的票数 */
    topSongVotes: number
  }
  /** 投稿量 Top 5 */
  topArtists: NamedValue[]
  /** 得票 Top 5 */
  topSongs: SystemTopSong[]
  platforms: NamedValue[]
  schedule: {
    count: number
    /** 开播天数（BroadcastStart 去重日期） */
    openDays: number
    /** 播出总时长（秒），时长缺失按 0 计 */
    totalSeconds: number
    /** 各播出时段排期数 */
    slots: NamedValue[]
  }
  semesters: SystemSemesterRow[]
  replay: {
    total: number
    approved: number
    /** 通过率（0-100 整数） */
    rate: number
  }
  collab: {
    total: number
  }
  cardCodes: {
    assigned: number
    redeemed: number
    recycled: number
    failed: number
  }
  community: {
    posts: number
    comments: number
    /** 帖子点赞 + 评论点赞 */
    likes: number
    /** 审核通过数 */
    approved: number
    /** 提交总数（通过率分母） */
    submitted: number
    reports: number
    appeals: number
    violations: number
    titles: number
    resonance: number
  }
  ops: {
    announcements: number
    nameChanges: number
  }
  source: {
    plugins: number
    enabled: number
    /** 当年新增的插件版本数 */
    revisions: number
  }
  storage: {
    files: number
    sizeBytes: number
  }
  notifications: {
    sent: number
    read: number
  }
  /** 在线峰值；采样表只保留 365 天，取不到时为 null */
  onlinePeak: {
    value: number
    /** 北京时间字符串，formatDateTime() 生成 */
    at: string
  } | null
  prev: SystemPrevYear | null
}

/** 分享链接列表项；时间字段为 formatDateTime() 生成的北京时间字符串 */
export interface YearReviewShareItem {
  id: string
  scope: 'USER' | 'SYSTEM'
  year: number
  /** 完整公开链接；仅生成时返回一次，列表页为 null（明文 token 不落库） */
  url: string | null
  hideIdentity: boolean
  viewCount: number
  createdAt: string
  expiresAt: string
  revoked: boolean
}

/** 公开分享页数据：payload 快照 + 分享元信息 */
export interface PublicYearReviewShare {
  scope: 'USER' | 'SYSTEM'
  year: number
  /** 公开页只读快照；hideIdentity 时昵称与头像已抹掉 */
  payload: PersonalYearReview | SystemYearReview
  /** 卡片图地址（真实 PNG URL） */
  cardUrl: string
  expiresAt: string
}
