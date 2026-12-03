import type { Locale } from '../i18n'

// Demo builds only: what the AI analyst answers in /ask before it suggests a report (backend #46,
// "answer first, then suggest"). The PagePulse and AI video answers agree with the sample reports
// in lib/data/reports.ts; any other product or market gets an answer written around its name.
// Answers never mention what a lookup cost: only the points of the reply are shown, under it.

export interface DemoAnswer {
  text: string
  sources: string[]
}

type Topic = 'product' | 'market'

/**
 * The lookups a demo answer about a product or a market stands on, as the backend reports a reply's
 * steps (tool.started / tool.completed live, `payload.steps` once saved, backend #169). The tools are
 * named so the demo's labels find them: community → Reddit · HN · Bluesky, web_search → web search.
 */
export function demoReplySteps(name: string): { id: string; tool: string; detail: string }[] {
  return [
    { id: 'item_1', tool: 'nichepop.community', detail: name },
    { id: 'item_2', tool: 'web_search', detail: name },
  ]
}

const PAGEPULSE_SOURCES = ['https://pagepulse.dev/pricing', 'https://www.indiehackers.com/post/quietstack-status-pages']
const AI_VIDEO_MORE_SOURCE = 'https://trends.google.com/trends/explore?q=lumen%20video%20ai'
const AI_VIDEO_SOURCES = ['https://trends.google.com/trends/explore?q=ai%20video%20generator', 'https://www.reddit.com/r/aivideo/']

const known: Record<Locale, Record<'pagepulse' | 'aiVideo', { first: string; more: string; pricing?: string }>> = {
  zh: {
    pagepulse: {
      first: [
        'pagepulse.dev 是给独立开发者和小团队用的在线监控 + 状态页工具，卖点是便宜、几分钟就能配好。',
        '',
        '**现在的情况**',
        '- **流量在涨**：近 30 天估算约 3.1K 次访问，比上个月多 22%，大部分来自自然搜索。',
        '- **排名在长尾词上**：有 41 个词进了前 20，但「uptime monitor」「status page」这类大词还被 pingward 和 UptimeRobot 占着。',
        '- **口碑不错**：X 和 Indie Hackers 上提到它的人多半说「配置简单」，抱怨集中在通知渠道少，还不能推到飞书和钉钉。',
        '',
        '**眼下有个时机**：pingward 三天前把入门套餐从 $19 涨到 $29/月，这周已经有 3 条帖子在问更便宜的替代品，这正是 PagePulse 能接住的人。',
        '',
        '总的来说，它在「给小项目用的便宜状态页」这个位置站住了，接下来值得去抢 “pingward alternative” 这类对比词。',
      ].join('\n'),
      more: [
        '接着往下说，PagePulse 接下来最值得做的三件事：',
        '',
        '1. **写一篇 “pingward alternative” 对比页**。月搜约 720，KD 14，现在排上去的对比页只有一个，而且是涨价前写的。趁涨价的讨论还热，3 小时左右能写完。',
        '2. **补一个「定时任务监控」的落地页**。“cron job monitoring free” 月搜约 390、KD 11，statuskit.dev 靠这个词每月多拿了不少注册，PagePulse 已经有这个功能，只是没有单独的页面。',
        '3. **回复正在找工具的人**。X 上的 @mara_ships 和 Indie Hackers 上的 quietstack 帖子都在问「有没有便宜的状态页」，还没有好答案。先认真回答问题，最后再说明 PagePulse 是你做的。',
        '',
        '要注意的风险：uptimely.io 这两个月涨得最快，定价和 PagePulse 几乎一样，如果它先拿下对比词，PagePulse 的长尾流量会被分走一部分。',
      ].join('\n'),
      pricing: [
        '在同类里算便宜的一档：',
        '',
        '| 产品 | 入门价 | 说明 |',
        '|---|---|---|',
        '| pagepulse.dev | 免费 · $8/月 | 免费版 5 个监控；付费版 1 分钟检查一次，状态页可以用自己的域名 |',
        '| pingward.com | $29/月 | 三天前刚从 $19 涨上来 |',
        '| uptimely.io | 免费 · $9–$49/月 | 价格最接近，涨得最快 |',
        '| statuskit.dev | $12/月 | 带定时任务监控 |',
        '',
        '对独立开发者来说 $8/月不算贵，帖子里也很少有人抱怨价格；大家更在意的是通知渠道少。如果要调价，与其降价，不如把飞书、钉钉这类通知放进付费版，让 $8 显得更值。',
      ].join('\n'),
    },
    aiVideo: {
      first: [
        'AI 视频生成还在快速增长，但不是谁都还能进：通用大词已经被占了，机会在更窄的地方。',
        '',
        '**需求**：赛道里 140 个追踪词近 30 天的搜索量加起来涨了 68%，新模型一发布，带模型名的词一周就能涨好几倍（比如 “lumen video ai” 7 天 +680%）。',
        '',
        '**竞争**：clipforge.ai 每月约 120 万访问，占着 “ai video generator” 和大部分带 “free” 的词；reelsmith.io 靠短视频模板拿走了 TikTok、Reels 的用户。这个月又冒出 12 个新工具。',
        '',
        '**用户在抱怨什么**：免费版导出带水印、30 秒的视频要排队十几分钟、按点数计费算不清一条视频多少钱。',
        '',
        '**还能进的地方**：',
        '- 垂直场景，比如 “ai video for real estate”，KD 只有 6，还没有专门的工具页；',
        '- 真实的「免费、无水印」对比，现在前 10 名都是各家自己的落地页；',
        '- 新模型的教程站，目前只有 2 个站在做。',
        '',
        '如果是做工具，建议从一个垂直场景切进去；如果是做内容站，新模型的教程和对比更快见效。',
      ].join('\n'),
      more: [
        '展开说说从哪里切进去：',
        '',
        '**做工具：选一个垂直场景**。房产是最好的例子：经纪人每周都要给新房源出短视频，愿意为「不用剪辑、直接出片」付钱。“ai video for real estate” 30 天内才出现，月搜约 480、KD 6，先做一个只服务这一个场景的工具页，比去和 clipforge 抢通用词现实得多。',
        '',
        '**做内容站：追新模型**。lumen video ai 两周前上线，月搜约 1,900、KD 9，广告主已经在出价，但只有 2 个站在写教程。新模型的窗口一般只有 4–6 周，过了就会被大站补上。',
        '',
        '**不建议的方向**：通用的 “ai video generator” 和 “text to video”，前者 KD 已经过 60，后者的前 10 全是融过资的工具。',
      ].join('\n'),
    },
  },
  en: {
    pagepulse: {
      first: [
        'pagepulse.dev is an uptime monitor and status page for indie developers and small teams. It sells on being cheap and set up in minutes.',
        '',
        '**Where it stands**',
        '- **Traffic is growing**: about 3.1K visits in the last 30 days (estimated), up 22% on the month before, mostly from organic search.',
        '- **It ranks on the long tail**: 41 keywords in the top 20, but the big terms like "uptime monitor" and "status page" still belong to pingward and UptimeRobot.',
        '- **People like it**: mentions on X and Indie Hackers mostly say it is easy to set up; the complaints are about missing alert channels.',
        '',
        '**There is an opening right now**: pingward raised its starter plan from $19 to $29/mo three days ago, and three posts this week ask for a cheaper alternative. Those are exactly the people PagePulse can win.',
        '',
        'Overall it has a solid spot as "the cheap status page for side projects". The next step worth taking is the comparison terms like "pingward alternative".',
      ].join('\n'),
      more: [
        'Going further, the three moves worth making for PagePulse:',
        '',
        '1. **Write a "pingward alternative" page.** About 720 searches a month, KD 14, and the only comparison page that ranks was written before the price change. About 3 hours of work while the price change is still being talked about.',
        '2. **Give cron monitoring its own landing page.** "cron job monitoring free" has about 390 searches a month and KD 11. statuskit.dev picks up sign-ups from it; PagePulse has the feature but no page for it.',
        '3. **Reply to the people looking.** @mara_ships on X and the quietstack thread on Indie Hackers both ask for a cheap status page and have no good answer yet. Answer the question first, then say you built PagePulse.',
        '',
        'The risk to watch: uptimely.io grew fastest in the last two months at nearly the same price. If it takes the comparison terms first, it splits PagePulse’s long-tail traffic.',
      ].join('\n'),
      pricing: [
        'It sits at the cheap end of its category:',
        '',
        '| Product | Starts at | Notes |',
        '|---|---|---|',
        '| pagepulse.dev | free · $8/mo | 5 monitors free; paid checks every minute and puts the status page on your own domain |',
        '| pingward.com | $29/mo | Raised from $19 three days ago |',
        '| uptimely.io | free · $9–$49/mo | Closest on price, growing fastest |',
        '| statuskit.dev | $12/mo | Includes cron monitoring |',
        '',
        'For an indie developer $8/mo is not much, and posts rarely complain about the price; what people miss is alert channels. Rather than cutting the price, adding Slack and Discord alerts to the paid plan would make the $8 feel like more.',
      ].join('\n'),
    },
    aiVideo: {
      first: [
        'AI video generation is still growing fast, but not every way in is still open: the generic terms are taken, and the openings are narrower.',
        '',
        '**Demand**: searches across 140 tracked keywords are up 68% in 30 days, and a new model’s name can grow several times over in a week ("lumen video ai" is +680% in 7 days).',
        '',
        '**Competition**: clipforge.ai has about 1.2M visits a month and owns "ai video generator" and most "free" queries; reelsmith.io won TikTok and Reels creators with templates. 12 new tools showed up this month.',
        '',
        '**What users complain about**: watermarks on free exports, 10+ minute queues for a 30-second clip, and credit pricing that hides what one video costs.',
        '',
        '**Where you can still get in**:',
        '- Vertical use cases: "ai video for real estate" has KD 6 and no dedicated tool page yet;',
        '- Honest "free, no watermark" comparisons: the top 10 is the tools’ own landing pages;',
        '- Guides for new models: only 2 sites cover the newest one so far.',
        '',
        'To build a tool, start with one vertical. For a content site, guides and comparisons for new models pay off faster.',
      ].join('\n'),
      more: [
        'More on where to start:',
        '',
        '**A tool: pick one vertical.** Real estate is the clearest: agents need short videos for every new listing and will pay for "no editing, straight to a clip". "ai video for real estate" appeared within the last 30 days, about 480 searches a month at KD 6. A tool page for that one use case is far more realistic than fighting clipforge for the generic terms.',
        '',
        '**A content site: follow new models.** lumen video ai launched two weeks ago: about 1,900 searches a month, KD 9, advertisers already bidding, and only 2 sites writing guides. A new model’s window is usually 4–6 weeks before the big sites catch up.',
        '',
        '**What to avoid**: the generic "ai video generator" and "text to video". The first is past KD 60; the top 10 of the second is all funded tools.',
      ].join('\n'),
    },
  },
}

function written(locale: Locale, topic: Topic, name: string, more: boolean): string {
  if (locale === 'zh') {
    if (topic === 'product') {
      return more
        ? [
            `再往下看 ${name}，有三件事值得留意：`,
            '',
            `1. **它靠什么词带来流量**：品牌词之外，看它在「替代品」「对比」「免费版」这几类词上有没有排名。这类词搜的人已经准备换产品，转化最高。`,
            `2. **竞品最近的动作**：有没有对手调价、发新功能或者停掉免费版。每一次变动都会让一批用户开始找替代品。`,
            `3. **用户在哪里讨论它**：Reddit、X 和独立开发者社区里的提问，往往比官网更能看出它的短板。`,
            '',
            `这三件事加起来，基本能判断 ${name} 是在稳步增长，还是只靠一阵热度。`,
          ].join('\n')
        : [
            `关于 ${name}，先说怎么判断它现在的处境：`,
            '',
            `- **流量从哪来**：品牌词之外，它在「替代品」「对比」「免费版」这几类词上有没有排名。搜这些词的人已经准备换产品，最能看出它在抢谁的用户。`,
            `- **竞品在做什么**：有没有对手最近调价、发新功能或者停掉免费版。每一次变动都会让一批用户开始找替代品。`,
            `- **用户怎么说**：Reddit、X 和独立开发者社区里关于它的提问和吐槽，往往比官网更能看出短板。`,
            '',
            `示例数据里只查过 PagePulse；${name} 的具体数字，要生成产品报告时才会去查。`,
          ].join('\n')
    }
    return more
      ? [
          `接着说「${name}」从哪里切进去：`,
          '',
          `1. **先找最窄的人群**：同一个需求里，谁最着急、最愿意付钱？从这一群人的说法里找词，竞争通常比通用词小得多。`,
          `2. **看大玩家没覆盖的地方**：头部产品的落地页都在抢通用词，「某个场景 + 工具」「免费 + 无限制」这类词经常没有专门的页面。`,
          `3. **用新动向抢时间**：新模型、新政策、某个大产品涨价，都会带来一波新搜索，窗口一般只有几周。`,
        ].join('\n')
      : [
          `「${name}」这个方向可以分三块看：`,
          '',
          `- **需求**：先看搜索量是在涨还是在平，以及新词出现得快不快。新词多，说明还有人在不断进来找方案。`,
          `- **竞争**：头部是谁、占着哪些大词，新进来的工具能不能靠「品牌名 + free」这类词排上去。`,
          `- **用户在抱怨什么**：抱怨最集中的地方，往往就是新产品能切进去的地方。`,
          '',
          `一般来说，如果大词已经被占、但细分场景还没有专门的产品，就还能进，只是要从窄的地方开始。`,
        ].join('\n')
  }
  if (topic === 'product') {
    return more
      ? [
          `Looking further at ${name}, three things are worth checking:`,
          '',
          `1. **Which terms bring it traffic**: beyond its brand, whether it ranks on "alternative", "vs" and "free" terms. People searching those are ready to switch.`,
          `2. **What competitors just did**: a price change, a new feature or a free plan dropped. Each one sends a group of users looking for something else.`,
          `3. **Where people discuss it**: questions on Reddit, X and indie communities show its weak spots better than its website does.`,
          '',
          `Together these tell you whether ${name} is growing steadily or riding a moment.`,
        ].join('\n')
      : [
          `Here is how to judge where ${name} stands:`,
          '',
          `- **Where its traffic comes from**: beyond its brand, whether it ranks on "alternative", "vs" and "free" terms. People searching those are ready to switch, so they show whose users it is winning.`,
          `- **What competitors are doing**: a recent price change, a new feature or a free plan dropped. Each one sends a group of users looking for something else.`,
          `- **What users say**: questions and complaints about it on Reddit, X and indie communities show its weak spots better than its website does.`,
          '',
          `The sample data only covers PagePulse; the numbers for ${name} are looked up when you generate a product report.`,
        ].join('\n')
  }
  return more
    ? [
        `More on how to get into "${name}":`,
        '',
        `1. **Start with the narrowest group**: who needs this most urgently and will pay? Their words make keywords with far less competition than the generic ones.`,
        `2. **Look where the big players are not**: leaders fight for the generic terms; "use case + tool" and "free + no limits" queries often have no dedicated page.`,
        `3. **Use timing**: a new model, a new rule or a big product raising prices brings a wave of new searches, usually for a few weeks.`,
      ].join('\n')
    : [
        `"${name}" is worth looking at in three parts:`,
        '',
        `- **Demand**: whether searches are growing or flat, and how quickly new terms appear. Many new terms means people keep arriving looking for a solution.`,
        `- **Competition**: who leads, which big terms they hold, and whether new tools can still rank on "brand + free" terms.`,
        `- **Complaints**: where users complain most is usually where a new product can get in.`,
        '',
        `As a rule, when the big terms are taken but niche use cases have no dedicated product, there is still room, starting narrow.`,
      ].join('\n')
}

const PRICING = /定价|价格|贵|便宜|多少钱|\bprice|\bpricing\b|\bcost/i
const isPagepulse = (name: string) => /pagepulse/i.test(name)
const isAiVideo = (name: string) => /视频|video/i.test(name)

/**
 * The demo's answer about a product or a market. `more` is the answer to a follow-up, or to a
 * second question about a subject the conversation already covered; a question about pricing gets
 * the pricing answer where the demo has one.
 */
export function demoAnswer(locale: Locale, topic: Topic, name: string, more = false, question = ''): DemoAnswer {
  const set = known[locale]
  if (topic === 'product' && isPagepulse(name)) {
    if (PRICING.test(question)) return { text: set.pagepulse.pricing ?? set.pagepulse.more, sources: [PAGEPULSE_SOURCES[0]] }
    return { text: more ? set.pagepulse.more : set.pagepulse.first, sources: more ? [PAGEPULSE_SOURCES[1]] : PAGEPULSE_SOURCES }
  }
  if (topic === 'market' && isAiVideo(name)) return { text: more ? set.aiVideo.more : set.aiVideo.first, sources: more ? [AI_VIDEO_MORE_SOURCE] : AI_VIDEO_SOURCES }
  return { text: written(locale, topic, name, more), sources: [] }
}

/** The demo's answer to a question about nothing in particular. */
export const DEMO_GENERAL: Record<Locale, string> = {
  zh: [
    '可以从三个角度看这个问题：',
    '',
    '1. **有没有人在找**：搜索量是否在涨，Reddit、X 上有没有人在问同样的问题。',
    '2. **谁已经在做**：排在前面的是大站还是小站，它们的页面有没有真正回答问题。',
    '3. **能不能赚到钱**：有没有人在为这个投广告，相关产品有没有联盟计划。',
    '',
    '告诉我一个具体的产品或赛道，我可以把这三点查得更具体。',
  ].join('\n'),
  en: [
    'There are three angles to this:',
    '',
    '1. **Is anyone looking**: whether searches are growing, and whether people on Reddit and X ask the same thing.',
    '2. **Who is already there**: whether the top results are big sites or small ones, and whether their pages really answer the question.',
    '3. **Can it make money**: whether advertisers bid on it, and whether related products run affiliate programs.',
    '',
    'Name a product or a market and I can make each of these specific.',
  ].join('\n'),
}

/**
 * Demo: a question about what is new on something ("最近有人在讨论 Raycast 吗"), answered before a
 * monitor is suggested under it (frontend #45). PagePulse gets what the sample data knows; anything
 * else an answer written around its name.
 */
export function demoRecentAnswer(locale: Locale, name: string): DemoAnswer {
  const pagepulse = /pagepulse/i.test(name)
  if (locale === 'zh') {
    return {
      text: pagepulse
        ? [
            '最近一周关于 PagePulse 的讨论不少，主要集中在两件事上：',
            '',
            '- **pingward 涨价之后找替代品的人**：Indie Hackers 上 quietstack 的帖子和 X 上 @mara_ships 都在问「有没有便宜的状态页」，有两条回复提到了 PagePulse。',
            '- **通知渠道**：Reddit r/selfhosted 有人说 PagePulse 配置很快，但还不能推到飞书和钉钉。',
            '',
            '整体口气偏正面，没有看到集中的差评。这类讨论变化很快，新帖子一般在竞品调价或发版后的几天里冒出来。',
          ].join('\n')
        : [
            `最近关于 ${name} 的讨论，可以从三个地方看：`,
            '',
            `- **Reddit 和 Hacker News**：有没有新帖子提到 ${name}，是在推荐、比较，还是在吐槽。`,
            `- **X 上的提及**：用户在说它的哪些功能，有没有人在问替代品。`,
            `- **它自己的动作**：最近有没有发新版本、调价或者换了首页的说法。`,
            '',
            `示例数据里没有 ${name} 的实时讨论；正式版会去这些地方查最近几天的新帖子。`,
          ].join('\n'),
      sources: pagepulse ? PAGEPULSE_SOURCES : [],
    }
  }
  return {
    text: pagepulse
      ? [
          'PagePulse has come up quite a bit this week, mostly around two things:',
          '',
          '- **People leaving pingward after its price rise**: the quietstack thread on Indie Hackers and @mara_ships on X both ask for a cheap status page, and two replies point to PagePulse.',
          '- **Alert channels**: on r/selfhosted someone says it is quick to set up but cannot alert to Slack or Discord yet.',
          '',
          'The tone is mostly positive, with no cluster of complaints. Talk like this moves fast: new posts tend to appear in the days after a competitor changes prices or ships.',
        ].join('\n')
      : [
          `Here is where to look for recent talk about ${name}:`,
          '',
          `- **Reddit and Hacker News**: new posts mentioning ${name}, and whether they recommend it, compare it or complain about it.`,
          `- **Mentions on X**: which features people bring up, and whether anyone asks for an alternative.`,
          `- **What it did itself**: a new release, a price change or new wording on its homepage.`,
          '',
          `The sample data has no live discussion of ${name}; the live version looks up the newest posts in these places.`,
        ].join('\n'),
    sources: pagepulse ? PAGEPULSE_SOURCES : [],
  }
}
