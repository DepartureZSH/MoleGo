// Read public summaries only from community roots approved by the alliance operator.
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import { BlockList } from 'node:net';

const reserved = new BlockList();
for (const [cidr, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
])
  reserved.addSubnet(cidr, bits);
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
function publicIP(ip) {
  return net.isIP(ip) === 4
    ? !reserved.check(ip)
    : net.isIP(ip) === 6 &&
        globalV6.check(ip, 'ipv6') &&
        !/^(2001:(?:db8|0):|2002:)/i.test(ip);
}
export function readPublicFeed(origin) {
  const url = new URL('/molego/v1/public-summary', origin);
  if (url.protocol !== 'https:' || (url.port && url.port !== '443'))
    throw Error('社区公共接口需要标准 HTTPS');
  const literal = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(literal) && !publicIP(literal)) throw Error('需要公共地址');
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        agent: false,
        signal: AbortSignal.timeout(3500),
        lookup(host, opts, cb) {
          dns.lookup(host, { all: true }, (err, addresses) => {
            if (err) return cb(err);
            const valid = addresses.filter((r) => publicIP(r.address));
            if (!valid.length) return cb(Error('需要公共地址'));
            return opts.all
              ? cb(null, valid)
              : cb(null, valid[0].address, valid[0].family);
          });
        },
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          return reject(Error('社区暂不可用'));
        }
        let size = 0;
        const chunks = [];
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size > 256000) req.destroy(Error('社区摘要过大'));
          else chunks.push(chunk);
        });
        res.on('error', reject);
        res.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString()));
          } catch (e) {
            reject(e);
          }
        });
      },
    );
    req.on('error', reject);
  });
}
export async function allianceSummary(
  domains,
  origin,
  local,
  read = readPublicFeed,
) {
  const month = new Date().toISOString().slice(0, 7),
    items = [];
  let publishing = 0,
    responding = 0,
    unavailable = 0,
    offset = 0;
  const workers = Array.from(
    { length: Math.min(6, domains.length) },
    async () => {
      while (offset < domains.length) {
        const { domain } = domains[offset++];
        try {
          const feed = domain === origin ? local() : await read(domain);
          if (
            feed.domain !== domain ||
            !Array.isArray(feed.items) ||
            feed.items.length > 500 ||
            !Number.isSafeInteger(feed.published) ||
            !Number.isSafeInteger(feed.responded)
          )
            throw Error('社区摘要无效');
          const visible = feed.items.map((r) => {
            if (
              typeof r.title !== 'string' ||
              !r.title.trim() ||
              r.title.length > 120 ||
              typeof r.id !== 'string' ||
              !/^[-\w]{1,100}$/.test(r.id) ||
              !['fcfs', 'bounty', 'proposal_bid'].includes(r.mode) ||
              !['accepted', 'settled', 'closed_unmanaged'].includes(r.state) ||
              !Number.isFinite(Date.parse(r.featured))
            )
              throw Error('精选条目无效');
            const link = new URL(r.url);
            if (link.origin !== domain || link.username || link.password)
              throw Error('帖子地址与来源不一致');
            return {
              id: r.id,
              domain,
              title: r.title,
              url: link.href,
              mode: r.mode,
              state: r.state,
              featured: r.featured,
              ...(r.referral === domain + '/molego/community'
                ? { referral: r.referral }
                : {}),
            };
          });
          items.push(...visible);
          if (feed.month === month) {
            publishing += Number(feed.published > 0);
            responding += Number(feed.responded > 0);
          }
        } catch {
          unavailable++;
        }
      }
    },
  );
  await Promise.all(workers);
  items.sort(
    (a, b) =>
      b.featured.localeCompare(a.featured) ||
      a.domain.localeCompare(b.domain) ||
      a.id.localeCompare(b.id),
  );
  return {
    items,
    month,
    approvedCommunities: domains.length,
    monthlyPublishingCommunities: publishing,
    monthlyRespondingCommunities: responding,
    unavailable,
  };
}
