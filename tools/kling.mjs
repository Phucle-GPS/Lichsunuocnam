#!/usr/bin/env node
/* =========================================================================
   KLING AI – Xưởng film Lịch sử Việt Nam (câu lệnh nhận dạng "film Lịch Sử Việt Nam")
   Hai cách dùng:
   1) GÓI PROMPT (không cần khóa API – dùng tài khoản Kling thường trên web/app):
        node tools/kling.mjs goi <id-trận>
        → video/kling-<id>/ + kling-<id>.zip: prompt tiếng Anh từng clip (5 hoặc 10 giây, 16:9),
          prompt ảnh khung đầu, negative prompt, bảng mốc thời gian theo giọng Manus, HUONG-DAN.txt,
          kling-jobs.json (danh sách clip cho cách 2).
   2) TỰ ĐỘNG QUA KLING API (cần cặp khóa API của Kling, tính phí theo gói API riêng):
        node tools/kling.mjs tao <id-trận>               → chỉ tạo CLIP MẪU đầu tiên (để duyệt trước)
        node tools/kling.mjs tao <id-trận> --clip 3,4    → tạo các clip chỉ định
        node tools/kling.mjs tao <id-trận> --tat-ca      → tạo mọi clip còn thiếu (sau khi đã duyệt mẫu)
        node tools/kling.mjs tao <id-trận> --thu         → in yêu cầu sẽ gửi, KHÔNG gọi mạng
        node tools/kling.mjs xem <id-trận>               → xem trạng thái các clip đã gửi
      Khóa API KHÔNG ghi vào repo, KHÔNG dán vào chat. Đặt trên máy chạy lệnh:
        biến môi trường KLING_ACCESS_KEY + KLING_SECRET_KEY, hoặc file ~/.kling.json
        {"access_key": "...", "secret_key": "..."}  (hay đường dẫn khác qua KLING_KEY_FILE).
      Tùy chọn: --may-chu <url> (mặc định https://api-singapore.klingai.com, hoặc KLING_API_BASE),
                --model <tên> (mặc định kling-v2-1, hoặc KLING_MODEL), --che-do std|pro.
      Ảnh khung đầu: đặt video/kling-<id>/khung-dau/clip-NN.jpg|png → clip đó dùng image-to-video.
   LƯU Ý: cấu trúc API (địa chỉ, JWT, trường dữ liệu) viết theo tài liệu Kling đã biết, CHƯA kiểm chứng
   trực tiếp – luôn chạy --thu rồi 1 clip mẫu trước. Clip Kling là MINH HỌA AI, không phải phim tư liệu:
   khi ghép vào phim phải ghi rõ "Minh họa AI".
   ========================================================================= */
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import vm from 'node:vm'; import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2), lenh = args[0], id = args[1], co = n => args.includes(n), gt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const HD = 'Cách dùng: node tools/kling.mjs goi|tao|xem <id-trận> [--clip 1,2] [--tat-ca] [--thu] [--model …] [--may-chu …] [--che-do std|pro]';
if (!['goi', 'tao', 'xem'].includes(lenh) || !id) { console.log(HD); process.exit(2); }
const DIR = path.join(ROOT, 'video', 'kling-' + id), JOBS = path.join(DIR, 'kling-jobs.json'), TT = path.join(DIR, 'trang-thai.json');
const pad = n => String(n).padStart(2, '0');

/* ---------------------------- 1. GÓI PROMPT ---------------------------- */
/* negative prompt theo thời kỳ: trận chống Pháp (từ 1858) phải CÓ lính, tàu châu Âu và súng → bỏ các mục cấm đó */
function negTheoThoiKy(neg, b) {
  const nam = +(String(b.year).match(/\d{3,4}/) || [0])[0];
  if (nam < 1850) return neg;
  return neg.split(',').map(x => x.trim()).filter(x => x && !/european ships or soldiers|^firearms$|anachronistic flags/i.test(x)).join(', ');
}
/* GÓI VIẾT TAY: kling/<id>.json (phong cách chung, nhân vật có ảnh tham chiếu, prompt từng clip bám lời dẫn) */
function goiVietTay(b, giong, KB) {
  fs.mkdirSync(path.join(DIR, 'nhan-vat'), { recursive: true }); fs.mkdirSync(path.join(DIR, 'giong-manus'), { recursive: true });
  const NV = Object.fromEntries(KB.nhan_vat.map(n => [n.ma, n]));
  KB.nhan_vat.forEach((n, k) => fs.writeFileSync(path.join(DIR, 'nhan-vat', `${pad(k + 1)}-${n.ma}.txt`), `NHÂN VẬT ${n.ma} – ${n.ten}\nTạo ẢNH THAM CHIẾU trong Kling (Image, tỉ lệ 16:9 hoặc 3:4), chọn ảnh đẹp nhất, lưu tên ${pad(k + 1)}-${n.ma}.png\n\nIMAGE PROMPT:\n${n.prompt_anh}\n\nMÔ TẢ (đã ghép sẵn vào prompt các clip có nhân vật này):\n${n.mo_ta}\n`));
  b.scenes.forEach((_, i) => { const f = path.join(ROOT, 'loi-dan', id, pad(i + 1) + '.mp3'); if (fs.existsSync(f)) fs.copyFileSync(f, path.join(DIR, 'giong-manus', `canh-${pad(i + 1)}.mp3`)); });
  const dau = [0]; giong.forEach(g => dau.push(+(dau[dau.length - 1] + g + 1).toFixed(2)));
  const daDung = {}, jobs = [];
  KB.clip.forEach((c, k) => {
    const n = k + 1, t0 = dau[c.canh - 1] + (daDung[c.canh] || 0); daDung[c.canh] = (daDung[c.canh] || 0) + c.thoi_luong;
    const ds = (c.nhan_vat || []).map(m => NV[m]).filter(Boolean);
    const prompt = [c.prompt, ds.length ? 'Characters: ' + ds.map(x => x.mo_ta).join('; ') + '.' : '', KB.phong_cach, 'No dialogue, no on-screen text, no subtitles.'].filter(Boolean).join(' ').replace(/\s+/g, ' ').slice(0, 2450);
    const sc = b.scenes[c.canh - 1];
    jobs.push({ clip: n, canh: c.canh, nhan: c.nhan, bat_dau: +t0.toFixed(1), thoi_luong: c.thoi_luong, ti_le: '16:9', nhan_vat: c.nhan_vat || [], prompt, negative_prompt: KB.negative, prompt_anh: c.prompt_anh + ' ' + KB.phong_cach.replace(/, no text on screen\.?/, '.'), loi_dan: sc ? sc.say : '' });
    fs.writeFileSync(path.join(DIR, 'prompt', `clip-${pad(n)}.txt`), `CLIP ${pad(n)} · Cảnh ${c.canh} · ${c.nhan}\n${c.thoi_luong} giây · 16:9 · bắt đầu ở giây ${t0.toFixed(1)} của phim\nNhân vật (ảnh tham chiếu đính kèm): ${ds.length ? ds.map(x => x.ma + ' – ' + x.ten).join(', ') : 'không'}\nLời dẫn đi kèm (giọng Manus, cảnh ${c.canh}): ${sc ? sc.say : ''}\n\nVIDEO PROMPT (dán vào Kling):\n${prompt}\n\nNEGATIVE PROMPT:\n${KB.negative}\n\nẢNH KHUNG ĐẦU (tùy chọn – tạo trong Kling Image rồi dùng Image to Video, lưu khung-dau/clip-${pad(n)}.png):\n${jobs[jobs.length - 1].prompt_anh}\n`);
  });
  fs.writeFileSync(path.join(DIR, '00-PHONG-CACH.txt'), `PHONG CÁCH CHUNG (đã ghép vào mọi prompt):\n${KB.phong_cach}\n\nNEGATIVE PROMPT CHUNG:\n${KB.negative}\n\nGHI CHÚ LỊCH SỬ:\n${KB.ghi_chu}\n`);
  return { jobs, tong: dau[dau.length - 1], vietTay: true };
}
function goi() {
  const ctx = { document: {}, console }; ctx.window = ctx; vm.createContext(ctx);
  for (const f of ['battles.js', 'lib/aiprompt.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx);
  const b = ctx.BATTLES.find(x => x.id === id); if (!b) throw new Error('Không có trận ' + id);
  const probe = f => +execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString();
  const giong = b.scenes.map((_, i) => { const f = path.join(ROOT, 'loi-dan', id, pad(i + 1) + '.mp3'); return fs.existsSync(f) ? probe(f) : 8; });
  fs.rmSync(DIR, { recursive: true, force: true }); fs.mkdirSync(path.join(DIR, 'prompt'), { recursive: true }); fs.mkdirSync(path.join(DIR, 'khung-dau'), { recursive: true });
  const KBf = path.join(ROOT, 'kling', id + '.json'); let jobs = [], t = 0, vietTay = false;
  if (fs.existsSync(KBf)) { const r = goiVietTay(b, giong, JSON.parse(fs.readFileSync(KBf, 'utf8'))); jobs = r.jobs; t = r.tong; vietTay = true; }
  else b.scenes.forEach((sc, i) => {
    const ps = ctx.AIPrompt.forScene(b, sc, i), moi = (giong[i] + 1) / ps.length;   // thời lượng khối giọng chia đều cho các clip của cảnh
    ps.forEach((p, k) => {
      const dur = moi > 6.5 ? 10 : 5, n = jobs.length + 1;
      // Kling: prompt ≤ 2500 ký tự; tắt âm thanh (lời dẫn chỉ là giọng Manus)
      const prompt = (p.video + ' No dialogue, no on-screen text, no subtitles.').slice(0, 2400), neg = negTheoThoiKy(p.negative || ctx.AIPrompt.NEG || '', b).slice(0, 2400);
      jobs.push({ clip: n, canh: i + 1, nhan: p.label, bat_dau: +(t + k * moi).toFixed(1), thoi_luong: dur, ti_le: '16:9', prompt, negative_prompt: neg, prompt_anh: p.image, loi_dan: sc.say || '' });
      fs.writeFileSync(path.join(DIR, 'prompt', `clip-${pad(n)}.txt`), `CLIP ${pad(n)} · Cảnh ${i + 1} · ${p.label} · ${dur} giây · 16:9\nLời dẫn (giọng Manus): ${sc.say || ''}\n\nVIDEO PROMPT:\n${prompt}\n\nNEGATIVE PROMPT:\n${neg}\n\nIMAGE PROMPT (khung đầu, tạo ảnh trong Kling rồi dùng Image to Video):\n${p.image}\n`);
    });
    t += giong[i] + 1;
  });
  fs.writeFileSync(JOBS, JSON.stringify({ tran: b.name, id, tong_giay: +t.toFixed(1), clip: jobs }, null, 1) + '\n');
  const bang = jobs.map(j => `clip-${pad(j.clip)}  cảnh ${j.canh}  ${String(j.bat_dau).padStart(5)}s  ${j.thoi_luong}s  ${j.nhan}${j.nhan_vat && j.nhan_vat.length ? '  [' + j.nhan_vat.join(', ') + ']' : ''}`).join('\n');
  const buocVietTay = vietTay ? `BƯỚC 0 – ẢNH THAM CHIẾU NHÂN VẬT (làm 1 lần, dùng cho mọi clip)
   Mở thư mục nhan-vat/: mỗi file là 1 nhân vật. Tạo ảnh bằng Kling Image (dán IMAGE PROMPT), chọn ảnh đẹp nhất,
   lưu đúng tên (vd. 01-TRAC.png). Đọc 00-PHONG-CACH.txt để biết phong cách và ghi chú lịch sử.
   Khi tạo từng clip, đính kèm ảnh của các nhân vật ghi trong ngoặc [ ] ở bảng mốc thời gian (tính năng tham chiếu
   nhiều ảnh / Elements của Kling, nếu tài khoản có), hoặc dùng Image to Video với ảnh khung đầu.

` : '';
  fs.writeFileSync(path.join(DIR, 'HUONG-DAN.txt'), `GÓI KLING AI – ${b.name.toUpperCase()} (Xưởng film Lịch sử Việt Nam)
${jobs.length} clip, khung 16:9, tổng ≈ ${t.toFixed(0)} giây theo giọng Manus${vietTay ? ' · kịch bản hình ảnh viết tay (kling/' + id + '.json)' : ''}.
Giọng Manus từng cảnh ở giong-manus/ để canh thời lượng – KHÔNG dùng tiếng nói do Kling tạo.

${buocVietTay}CÁCH 1 – TÀI KHOẢN KLING THƯỜNG (web/app)
1. Mở Kling → Video → chọn mô hình mới nhất, tỉ lệ 16:9, thời lượng như ghi trong từng file prompt/clip-NN.txt.
2. Dán VIDEO PROMPT vào ô prompt, NEGATIVE PROMPT vào ô negative (nếu có). Tắt/bỏ âm thanh do Kling tạo.
3. Muốn nhân vật, trang phục nhất quán: tạo ảnh khung đầu bằng IMAGE PROMPT (Kling Image), rồi dùng Image to Video.
   Lưu ảnh đó vào khung-dau/clip-NN.jpg để lần sau (hoặc cách 2) dùng lại.
4. Tải clip về, đặt tên clip-NN.mp4. Trong app: Dự án của bạn → dự án lấy từ trận này → bấm cảnh → Thêm ảnh/video,
   hoặc gửi lại các clip cho Claude để ghép với giọng Manus, nhạc, phụ đề.
5. Clip Kling là MINH HỌA AI (không phải phim tư liệu): khi đăng phải ghi "Minh họa AI". Kiểm tra trang phục, vũ khí,
   cờ hiệu đúng thời kỳ; clip sai lịch sử (máy bay ở trận cổ, chữ lạ, đầu tách cổ…) thì tạo lại.

CÁCH 2 – TỰ ĐỘNG QUA KLING API (cần khóa API, phí API tính riêng)
   node tools/kling.mjs tao ${id} --thu     (xem trước yêu cầu, không tốn phí)
   node tools/kling.mjs tao ${id}           (tạo 1 clip mẫu để duyệt)
   node tools/kling.mjs tao ${id} --tat-ca  (tạo các clip còn lại)
   Clip tải về: clips/clip-NN.mp4. Khóa API đặt trong biến môi trường hoặc ~/.kling.json – không ghi vào repo.

MỐC THỜI GIAN (giây tính từ đầu phim; clip Kling 5/10 giây có thể dài hơn đoạn lời – cắt bớt khi ghép):
${bang}
`);
  const zip = path.join(ROOT, 'video', `kling-${id}.zip`); fs.rmSync(zip, { force: true });
  execFileSync('zip', ['-qr', zip, path.basename(DIR)], { cwd: path.dirname(DIR) });
  console.log(`✔ ${jobs.length} prompt clip Kling · ${path.relative(ROOT, DIR)}/ · ${path.relative(ROOT, zip)}`);
}

/* ---------------------------- 2. KLING API ---------------------------- */
function khoa() {
  let ak = process.env.KLING_ACCESS_KEY, sk = process.env.KLING_SECRET_KEY;
  if (!ak || !sk) { const f = process.env.KLING_KEY_FILE || path.join(os.homedir(), '.kling.json'); if (fs.existsSync(f)) { const j = JSON.parse(fs.readFileSync(f, 'utf8')); ak = j.access_key; sk = j.secret_key; } }
  if (!ak || !sk) { console.log('✖ Chưa có khóa Kling API. Đặt KLING_ACCESS_KEY và KLING_SECRET_KEY (hoặc file ~/.kling.json) trên máy chạy lệnh – không ghi vào repo, không dán vào chat.'); process.exit(1); }
  return { ak, sk };
}
const b64u = b => Buffer.from(b).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
function jwt({ ak, sk }) {   // HS256, hạn 30 phút
  const now = Math.floor(Date.now() / 1000), h = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' })), p = b64u(JSON.stringify({ iss: ak, exp: now + 1800, nbf: now - 5 }));
  return `${h}.${p}.${b64u(crypto.createHmac('sha256', sk).update(`${h}.${p}`).digest())}`;
}
const BASE = (gt('--may-chu') || process.env.KLING_API_BASE || 'https://api-singapore.klingai.com').replace(/\/$/, '');
const MODEL = gt('--model') || process.env.KLING_MODEL || 'kling-v2-1', MODE = gt('--che-do', 'std');
async function goiApi(K, method, p, body) {
  const r = await fetch(BASE + p, { method, headers: { Authorization: 'Bearer ' + jwt(K), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const txt = await r.text(); let j; try { j = JSON.parse(txt); } catch (e) { throw new Error(`Kling trả về HTTP ${r.status}: ${txt.slice(0, 200)}`); }
  if (!r.ok || (j.code != null && j.code !== 0)) throw new Error(`Kling lỗi (HTTP ${r.status}, code ${j.code}): ${j.message || txt.slice(0, 200)}`);
  return j.data;
}
const ngu = ms => new Promise(r => setTimeout(r, ms));
async function tao() {
  if (!fs.existsSync(JOBS)) { console.log(`✖ Chưa có gói – chạy trước: node tools/kling.mjs goi ${id}`); process.exit(1); }
  const J = JSON.parse(fs.readFileSync(JOBS, 'utf8')), tt = fs.existsSync(TT) ? JSON.parse(fs.readFileSync(TT, 'utf8')) : {};
  const chon = gt('--clip') ? gt('--clip').split(',').map(Number) : co('--tat-ca') ? J.clip.map(c => c.clip) : [J.clip[0].clip];
  const ds = J.clip.filter(c => chon.includes(c.clip) && !(tt[c.clip] && tt[c.clip].file && fs.existsSync(path.join(DIR, tt[c.clip].file))));
  if (!ds.length) { console.log('✔ Các clip đã chọn đều đã có.'); return; }
  const body = c => { const anh = ['jpg', 'jpeg', 'png'].map(e => path.join(DIR, 'khung-dau', `clip-${pad(c.clip)}.${e}`)).find(fs.existsSync);
    const b = { model_name: MODEL, prompt: c.prompt, negative_prompt: c.negative_prompt, mode: MODE, duration: String(c.thoi_luong), cfg_scale: 0.5 };
    if (anh) return { kieu: 'image2video', anh, b: { ...b, image: fs.readFileSync(anh).toString('base64') } };
    return { kieu: 'text2video', b: { ...b, aspect_ratio: c.ti_le } }; };
  if (co('--thu')) { ds.forEach(c => { const x = body(c); console.log(`— clip-${pad(c.clip)} → POST ${BASE}/v1/videos/${x.kieu}${x.anh ? ' (ảnh ' + path.basename(x.anh) + ')' : ''}\n  ${JSON.stringify({ ...x.b, image: x.b.image ? '<base64>' : undefined, prompt: x.b.prompt.slice(0, 160) + '…', negative_prompt: '…' })}`); }); console.log(`(chạy thử – không gọi mạng; ${ds.length} clip)`); return; }
  const K = khoa(); fs.mkdirSync(path.join(DIR, 'clips'), { recursive: true });
  for (const c of ds) {
    const x = body(c); let task = tt[c.clip];
    if (!task || !task.task_id || task.trang_thai === 'failed') { const d = await goiApi(K, 'POST', `/v1/videos/${x.kieu}`, x.b); task = tt[c.clip] = { task_id: d.task_id, kieu: x.kieu, trang_thai: d.task_status, gui_luc: new Date().toISOString() }; fs.writeFileSync(TT, JSON.stringify(tt, null, 1)); console.log(`▶ clip-${pad(c.clip)} đã gửi (${x.kieu}, task ${d.task_id})`); }
    for (let lan = 0; lan < 120; lan++) {   // chờ tối đa ~20 phút
      const d = await goiApi(K, 'GET', `/v1/videos/${task.kieu}/${task.task_id}`); task.trang_thai = d.task_status;
      if (d.task_status === 'succeed') { const url = d.task_result?.videos?.[0]?.url; if (!url) throw new Error('Kling báo xong nhưng không có đường dẫn video');
        const f = `clips/clip-${pad(c.clip)}.mp4`, v = await fetch(url); fs.writeFileSync(path.join(DIR, f), Buffer.from(await v.arrayBuffer())); task.file = f; console.log(`✔ clip-${pad(c.clip)} → ${path.relative(ROOT, path.join(DIR, f))}`); break; }
      if (d.task_status === 'failed') { console.log(`✖ clip-${pad(c.clip)} thất bại: ${d.task_status_msg || ''}`); break; }
      fs.writeFileSync(TT, JSON.stringify(tt, null, 1)); await ngu(10000);
    }
    fs.writeFileSync(TT, JSON.stringify(tt, null, 1));
  }
  if (!co('--tat-ca') && !gt('--clip')) console.log('→ Đây là CLIP MẪU. Xem và duyệt trước khi chạy --tat-ca.');
}
function xem() {
  const J = fs.existsSync(JOBS) ? JSON.parse(fs.readFileSync(JOBS, 'utf8')) : null, tt = fs.existsSync(TT) ? JSON.parse(fs.readFileSync(TT, 'utf8')) : {};
  if (!J) { console.log(`Chưa có gói kling-${id}.`); return; }
  J.clip.forEach(c => { const s = tt[c.clip]; console.log(`clip-${pad(c.clip)} · cảnh ${c.canh} · ${c.thoi_luong}s · ${s ? (s.file ? '✔ ' + s.file : s.trang_thai) : 'chưa gửi'}`); });
}
if (lenh === 'goi') goi(); else if (lenh === 'tao') await tao(); else xem();
