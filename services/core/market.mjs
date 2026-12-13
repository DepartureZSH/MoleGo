import { failure } from '@ownwe/schema';
import { reject, modes } from '../../packages/sdk/lifecycle.mjs';
import { folderReference, formatNames } from '../../packages/sdk/templates.mjs';
import { field } from './community-ops.mjs';

export function marketplace(db, auth, origin) {
  db.exec(`CREATE TABLE IF NOT EXISTS listings(slug TEXT PRIMARY KEY,seller TEXT NOT NULL,listed TEXT);
    CREATE TABLE IF NOT EXISTS releases(slug TEXT,version TEXT,manifest TEXT NOT NULL,status TEXT NOT NULL,reviewed_by TEXT,note TEXT,PRIMARY KEY(slug,version));
    CREATE TABLE IF NOT EXISTS installs(scope TEXT,owner TEXT,slug TEXT,version TEXT NOT NULL,PRIMARY KEY(scope,owner,slug));
    CREATE TABLE IF NOT EXISTS licenses(slug TEXT,sub TEXT,PRIMARY KEY(slug,sub));`);
  const sample = {
    name: '出版交接清单',
    description: '为排版委托提供可人工确认的文件夹交接模板。',
    kind: 'template',
    price: 'free',
    priceNote: '免费',
    permissions: '向发布人模板库添加一个模板',
    compute: false,
    template: {
      title: '排版源文件交接',
      brief: '交付包含源文件、导出稿和字体说明的文件夹。',
      mode: 'proposal_bid',
      format: 'folder_bundle',
    },
  };
  db.prepare(
    "INSERT OR IGNORE INTO listings VALUES('print-handoff','aigo-system','1.0.0')",
  ).run();
  db.prepare(
    "INSERT OR IGNORE INTO releases VALUES('print-handoff','1.0.0',?,'approved','aigo-system','')",
  ).run(JSON.stringify(sample));
  const expand = (r) =>
    r
      ? {
          slug: r.slug,
          version: r.version,
          ...JSON.parse(r.manifest),
          status: r.status,
          note: r.note || '',
        }
      : null;
  const listing = (slug) =>
    db.prepare('SELECT * FROM listings WHERE slug=?').get(slug);
  const release = (slug, v) =>
    expand(
      db
        .prepare('SELECT * FROM releases WHERE slug=? AND version=?')
        .get(slug, v),
    );
  const list = () =>
    db
      .prepare(
        'SELECT r.* FROM listings l JOIN releases r ON r.slug=l.slug AND r.version=l.listed ORDER BY l.slug',
      )
      .all()
      .map(expand);
  function detail(slug) {
    const v = listing(slug)?.listed;
    if (!v) reject('此商品未上架', 404);
    return release(slug, v);
  }
  const seller = (u) => {
    if (!['publisher', 'fulfiller'].includes(auth.role(u)))
      throw failure('ROLE_NOT_GRANTED');
    auth.access(u, auth.role(u));
  };
  function submit(u, b) {
    seller(u);
    const slug = field(b.slug, '标识', 48),
      version = field(b.version, '版本', 32);
    if (
      !/^[a-z][a-z0-9-]{1,47}$/.test(slug) ||
      !/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(version)
    )
      reject('标识使用小写字母、数字或连字符，版本采用 x.y.z');
    if (
      [
        'seller',
        'installed',
        'licenses',
        'install',
        'submit',
        'withdraw',
        'license',
        'uninstall',
      ].includes(slug)
    )
      reject('此标识已被系统使用');
    const entry = listing(slug);
    if (entry && entry.seller !== u.sub) throw failure('ROLE_NOT_GRANTED');
    if (release(slug, version)) reject('该版本已提交，请填写新版本号', 409);
    const name = field(b.name, '名称', 80),
      description = field(b.description, '介绍', 1000),
      price = b.price,
      kind = b.kind;
    if (
      !['free', 'once', 'subscription', 'usage'].includes(price) ||
      !['template', 'agent'].includes(kind)
    )
      reject('请选择插件类型和定价方式');
    const manifest = {
      name,
      description,
      price,
      kind,
      priceNote:
        price === 'free' ? '免费' : field(b.priceNote, '定价说明', 120),
      permissions:
        kind === 'template'
          ? '向发布人模板库添加一个模板'
          : '打开供应商提供的 Agent 入口',
      compute: kind === 'agent' && (b.compute === true || b.compute === 'yes'),
    };
    if (kind === 'template') {
      if (
        !Object.hasOwn(modes, b.mode) ||
        !Object.hasOwn(formatNames, b.format)
      )
        reject('模板的交付设置无效');
      manifest.template = {
        title: field(b.title, '委托标题', 120),
        brief: field(b.brief, '委托正文', 1500),
        mode: b.mode,
        format: b.format,
      };
    } else {
      manifest.url = folderReference(b.url);
      if (!manifest.url) reject('请填写 Agent 的 HTTPS 入口');
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('INSERT OR IGNORE INTO listings(slug,seller) VALUES(?,?)').run(
        slug,
        u.sub,
      );
      db.prepare(
        "INSERT INTO releases(slug,version,manifest,status) VALUES(?,?,?,'pending')",
      ).run(slug, version, JSON.stringify(manifest));
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return { slug, version, status: 'pending' };
  }
  function review(u, b) {
    auth.platform(u);
    const r = release(String(b.slug), String(b.version));
    if (!r || r.status !== 'pending') reject('该版本没有待审申请', 409);
    if (!['approve', 'decline'].includes(b.decision)) reject('审核决定无效');
    const status = b.decision === 'approve' ? 'approved' : 'declined',
      note = status === 'declined' ? field(b.note, '退回原因', 300) : '';
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(
        'UPDATE releases SET status=?,reviewed_by=?,note=? WHERE slug=? AND version=?',
      ).run(status, u.sub, note, r.slug, r.version);
      if (status === 'approved')
        db.prepare('UPDATE listings SET listed=? WHERE slug=?').run(
          r.version,
          r.slug,
        );
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return { status };
  }
  function withdraw(u, slug) {
    const r = listing(slug);
    if (!r || (r.seller !== u.sub && !(auth.role(u) === 'admin' && auth.isPlatform(u))))
      throw failure('ROLE_NOT_GRANTED');
    db.prepare('UPDATE listings SET listed=NULL WHERE slug=?').run(slug);
    return { slug, listed: false };
  }
  function target(u, scope) {
    if (scope === 'community') {
      auth.admin(u);
      return origin;
    }
    if (scope !== 'client') reject('请选择安装到社区或我的工作台');
    seller(u);
    return u.sub;
  }
  function install(u, b) {
    const owner = target(u, b.scope),
      r = detail(String(b.slug));
    if (b.confirm !== true && b.confirm !== 'yes')
      reject('安装前请确认版本与权限');
    if (b.version !== r.version) reject('商品版本已更新，请重新确认', 409);
    if (
      r.price !== 'free' &&
      !db
        .prepare('SELECT 1 FROM licenses WHERE slug=? AND sub=?')
        .get(r.slug, owner)
    )
      reject('此目标尚未获得供应商授权', 403);
    db.prepare(
      'INSERT INTO installs VALUES(?,?,?,?) ON CONFLICT(scope,owner,slug) DO UPDATE SET version=excluded.version',
    ).run(b.scope, owner, r.slug, r.version);
    return { scope: b.scope, slug: r.slug, version: r.version };
  }
  function uninstall(u, b) {
    const owner = target(u, b.scope);
    db.prepare('DELETE FROM installs WHERE scope=? AND owner=? AND slug=?').run(
      b.scope,
      owner,
      String(b.slug),
    );
    return { ok: true };
  }
  function entitle(u, b) {
    const l = listing(String(b.slug));
    if (!l || l.seller !== u.sub) throw failure('ROLE_NOT_GRANTED');
    const owner = field(b.owner, '授权目标', 500);
    if (
      owner !== origin &&
      !db.prepare('SELECT 1 FROM accounts WHERE sub=?').get(owner)
    )
      reject('授权目标不是本社区或已登记账号');
    db.prepare('INSERT OR IGNORE INTO licenses VALUES(?,?)').run(l.slug, owner);
    return { ok: true };
  }
  function installed(u) {
    if (auth.role(u) !== 'admin') seller(u);
    else auth.admin(u);
    return db
      .prepare(
        "SELECT r.*,i.scope FROM installs i JOIN releases r ON r.slug=i.slug AND r.version=i.version WHERE (i.scope='community' AND i.owner=?) OR (i.scope='client' AND i.owner=?) ORDER BY i.scope,r.slug",
      )
      .all(origin, u.sub)
      .map((r) => ({ ...expand(r), scope: r.scope }));
  }
  function templateInfo(slug) {
    const [key, version] = slug.split('@'),
      r = key && version && release(key, version);
    if (!r || r.status !== 'approved' || r.kind !== 'template') return null;
    return {
      slug,
      name: r.name,
      version: r.version,
      format: r.template.format,
      mode: r.template.mode,
    };
  }
  function templatesFor(u) {
    return [
      ...new Map(
        installed(u)
          .filter((r) => r.kind === 'template')
          .map((r) => {
            const slug = r.slug + '@' + r.version;
            return [slug, { slug, name: r.name, ...r.template }];
          }),
      ).values(),
    ];
  }
  const pending = () =>
    db
      .prepare("SELECT * FROM releases WHERE status='pending' ORDER BY rowid")
      .all()
      .map(expand);
  const mine = (u) =>
    db
      .prepare(
        'SELECT r.*,l.listed FROM releases r JOIN listings l ON l.slug=r.slug WHERE l.seller=? ORDER BY r.rowid DESC',
      )
      .all(u.sub)
      .map((r) => ({ ...expand(r), listed: r.listed === r.version }));
  const licenses = (u) =>
    db
      .prepare(
        'SELECT l.slug,l.listed FROM listings l JOIN licenses x ON x.slug=l.slug WHERE x.sub=? OR x.sub=?',
      )
      .all(u.sub, origin);
  return {
    list,
    detail,
    pending,
    mine,
    submit,
    review,
    withdraw,
    install,
    uninstall,
    installed,
    entitle,
    licenses,
    templatesFor,
    templateInfo,
  };
}
