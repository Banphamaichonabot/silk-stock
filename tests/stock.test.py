# ทดสอบหน้าคลังด้วยเบราว์เซอร์อัตโนมัติ + API จำลอง: python3 stock.test.py
import asyncio, json, re
from playwright.async_api import async_playwright
APP='file:///home/claude/silk-stock/index.html'
R={'pass':0,'fail':[]}
def ok(c,name,extra=None):
    if c: R['pass']+=1
    else: R['fail'].append(name+('' if extra is None else ' → '+str(extra)[:220]))
def items():
    return [
     {"id":"A-001","code":"A-001","price":3000,"qty":1,"status":"reserved","web_virtual":True,"web_hold":{"n":1,"orders":[{"id":"W1","status":"pending","until":"2099-01-01T15:00:00Z"}]},"img_path":"a.jpg","sale_path":"s.jpg","extra_paths":["1.jpg","2.jpg"],"pattern":"ลายจี่เพชร","color_main":"แดง","category":"ผ้าไหม","created_at":"2026-12-01","chat":"ผืนนี้ลายจี่เพชรค่ะ"},
     {"id":"A-002","code":"A-002","price":2000,"qty":1,"status":"reserved","web_virtual":True,"web_hold":{"n":1,"orders":[{"id":"W2","status":"review","until":"2099-01-01T15:00:00Z"}]},"img_path":"b.jpg","extra_paths":[],"pattern":"ลายกงสาย","category":"ผ้าไหม","created_at":"2026-12-02"},
     {"id":"A-003","code":"A-003","price":1500,"qty":1,"status":"ready","img_path":"c.jpg","extra_paths":[],"pattern":"ลายนาค","category":"ผ้าไหม","created_at":"2026-12-03"}]
ORD=[{"id":"W2","items":[{"id":"A-002","n":1,"price":2000,"name":"ลายกงสาย"}],"total":2050,"ship":50,"name":"สมหญิง ใจดี","phone":"0812345678","addr":"12 หมู่ 3 ต.ศรีบุญเรือง อ.ชนบท จ.ขอนแก่น 40180","note":"","status":"review","slip_url":"https://x/slip.jpg","created_at":"2026-12-07T10:00:00Z","test":False},
     {"id":"W3","items":[{"id":"A-003","n":1,"price":1500,"name":"ลายนาค"}],"total":1550,"ship":50,"name":"ก","phone":"0899999999","addr":"x 40000","status":"paid","created_at":"2026-12-07T09:00:00Z","test":False},
     {"id":"W4","items":[],"total":100,"ship":0,"name":"ข","phone":"0800000000","addr":"y 40000","status":"expired","created_at":"2026-12-07T08:00:00Z","test":False}]
class Mock:
    def __init__(s): s.calls=[]; s.fail={}; s.promos=[]
    async def h(s,route):
        b=json.loads(route.request.post_data or '{}'); a=b.get('action'); s.calls.append(b)
        if a in s.fail: st,d=s.fail[a]; return await route.fulfill(status=st,content_type='application/json',body=json.dumps(d))
        d={"login":{"ok":True,"ai":True},"config":{"ai":True,"pinSet":True},"list":{"items":items(),"sales":[],"patterns":["ลายจี่เพชร"]},"orders":{"orders":ORD},"promos":{"promos":s.promos},
           "reviews_admin":{"reviews":[{"id":7,"name":"น้อย","body":"ผ้าสวย","rating":5,"status":"pending","created_at":"2026-12-07T10:00:00Z"}]},
           "stats":{"stats":[{"day":"2026-12-07","kind":"view","key":"a-001","n":12},{"day":"2026-12-07","kind":"view","key":"a-003","n":3},{"day":"2026-12-07","kind":"search0","key":"ลายลูกแก้ว","n":4},{"day":"2026-12-07","kind":"search","key":"แดง","n":2},{"day":"2026-12-07","kind":"cart","key":"a-001","n":3},{"day":"2026-12-07","kind":"chat","key":"cart","n":1}]},
           "checkout_get":{"cfg":{"on":False,"ship":50,"hold":15,"promptpay":""}},"status":{"ok":True,"cancelled":["W1"]},"patembs":{"examples":[]},"catembs":{"examples":[]}}.get(a,{"ok":True})
        if a=='checkout_save': d={"ok":True,"cfg":b['cfg']}
        await route.fulfill(status=200,content_type='application/json',body=json.dumps(d))
async def page(b,m,w=1100,h=900):
    ctx=await b.new_context(viewport={'width':w,'height':h}); await ctx.grant_permissions(['clipboard-read','clipboard-write'])
    pg=await ctx.new_page(); pg.set_default_timeout(6000); errs=[]; dialogs=[]
    pg.on('pageerror',lambda e:errs.append(str(e)))
    await pg.route(re.compile(r'.*(jsdelivr|googleapis|gstatic|huggingface).*'),lambda r:r.abort())
    await pg.route('**/functions/v1/silk-api',m.h)
    await pg.route('**/storage/v1/object/**',lambda r:r.fulfill(path='/home/claude/banphamaichonabot.github.io/apple-touch-icon.png',content_type='image/png'))
    await pg.route('**/rest/v1/**',lambda r:r.fulfill(status=200,content_type='application/json',body='[]'))
    await pg.add_init_script("localStorage.setItem('silkPin','0000')")
    pg.dialog_answer=True
    async def on_dialog(d):
        dialogs.append(d.message)
        if d.type=='alert': await d.accept()
        elif d.type=='prompt': await d.accept()
        else: await (d.accept() if pg.dialog_answer else d.dismiss())
    pg.on('dialog',lambda d:asyncio.ensure_future(on_dialog(d)))
    await pg.goto(APP); await pg.wait_for_timeout(2500)
    return pg,errs,dialogs
async def tab(pg,t): await pg.evaluate(f"document.querySelector('[data-tab={t}]').click()"); await pg.wait_for_timeout(900)
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch()
    # 1 โหลด + ทุกแท็บ
    try:
        m=Mock(); pg,errs,dl=await page(b,m)
        ok(await pg.evaluate("document.querySelectorAll('.tabs button').length")==6,'มี 6 แท็บ')
        for t in ['new','stock','pat','promo','web','tag']:
            await tab(pg,t); ok(await pg.evaluate(f"!document.querySelector('#t-{t}').classList.contains('hide')"),f'เปิดแท็บ {t} ได้')
        ok(not errs,'เปิดทุกแท็บไม่มี error',errs)
        await pg.wait_for_timeout(4500)
        ok(await pg.evaluate("document.querySelector('#wCount').textContent")=='3','ตัวเลขงานค้างที่แท็บหน้าร้าน (2 ออเดอร์ + 1 รีวิว)',await pg.evaluate("document.querySelector('#wCount').textContent"))
        await pg.close()
    except Exception as e: R['fail'].append('พัง #1: '+str(e)[:150])
    # 2 คลัง: ป้ายจองเว็บ
    try:
        m=Mock(); pg,errs,dl=await page(b,m); await tab(pg,'stock')
        wh=await pg.evaluate("[...document.querySelectorAll('.c .wh')].map(e=>e.textContent)")
        ok(len(wh)==2 and any('จองผ่านเว็บ' in x for x in wh) and any('แนบสลิปแล้ว' in x for x in wh),'ป้ายจองเว็บ/แนบสลิปบนการ์ด',wh)
        f=await pg.evaluate("document.querySelector('#stF').innerText"); ok('จองแล้ว 2' in f,'นับในหมวดจองแล้ว',f)
        # เปลี่ยนสถานะผืนที่จอง (ยกเลิกในกล่องยืนยัน)
        pg.dialog_answer=False; n0=len(m.calls)
        await pg.select_option('select[data-stid="A-001"]','ready'); await pg.wait_for_timeout(500)
        ok(any('ยกเลิกทันที' in x for x in dl),'เตือนก่อนปล่อยผืนที่จองเว็บ',dl)
        ok(not any(c.get('action')=='status' for c in m.calls[n0:]),'กดยกเลิกในกล่องเตือน = ไม่เปลี่ยน')
        ok(await pg.input_value('select[data-stid="A-001"]')=='reserved','สถานะกลับเป็นเดิม')
        pg.dialog_answer=True
        await pg.select_option('select[data-stid="A-001"]','ready'); await pg.wait_for_timeout(700)
        ok(any(c.get('action')=='status' and c.get('id')=='A-001' for c in m.calls),'ยืนยันแล้วเปลี่ยนสถานะ')
        ban=await pg.evaluate("document.body.innerText"); ok('ยกเลิกการจองเว็บ W1' in ban,'แจ้งว่ายกเลิกออเดอร์เว็บแล้ว')
        dl.clear(); n0=len(m.calls)
        await pg.select_option('select[data-stid="A-002"]','sold'); await pg.wait_for_timeout(600)
        ok(any('แนบสลิป' in x for x in dl) and not any(c.get('action')=='status' for c in m.calls[n0:]),'ลูกค้าแนบสลิปแล้ว: ห้ามเปลี่ยน + แจ้งให้ไปตรวจ',dl)
        m.fail['status']=(409,{"error":"webpaid"}); await pg.select_option('select[data-stid="A-003"]','sold'); await pg.wait_for_timeout(800)
        ok('แนบสลิปแล้ว' in await pg.evaluate("document.body.innerText"),'เซิร์ฟเวอร์ปฏิเสธ webpaid → แจ้งเตือน')
        ok(not errs,'ไม่มี error ในคลัง',errs); await pg.close()
    except Exception as e: R['fail'].append('พัง #2: '+str(e)[:150])
    # ประวัติผืน: เปิดแก้ไขแล้วเห็นวันที่ลง + เครื่อง และเปลี่ยนสถานะแล้วส่งบันทึกไป silk-log
    try:
        m=Mock(); pg,errs,dl=await page(b,m); LOG=[]
        async def lh(route):
            bb=json.loads(route.request.post_data or '{}'); LOG.append(bb)
            d={"log":[{"t":"2026-12-08T15:51:00Z","a":"add","dev":"iPhone · Safari","p":[1500]},{"t":"2026-12-08T16:10:00Z","a":"edit","dev":"Windows · Chrome","f":["price"],"p":[1500,1290]}],"created_at":"2026-12-08T15:51:00Z"} if bb.get('action')=='get' else {"costs":{"A-003":1000}} if bb.get('action')=='costs' else {"ok":True}
            await route.fulfill(status=200,content_type='application/json',body=json.dumps(d))
        await pg.route('**/functions/v1/silk-log',lh); await tab(pg,'stock')
        await pg.wait_for_timeout(800); cs=await pg.inner_text('#costSum')
        ok('฿1,000' in cs and '฿500' in cs,'สรุปต้นทุน: ทุนในผ้า + กำไรถ้าขายหมด',cs)
        await pg.click('[data-card="A-003"] [data-open]'); await pg.wait_for_timeout(500)
        dt=await pg.inner_text('dialog[open]') if await pg.query_selector('dialog[open]') else ''
        ok('ต้นทุน' in dt and 'กำไร ฿500 (33%)' in dt,'หน้ารายละเอียด: ต้นทุน + กำไร',dt[:300])
        await pg.click('[data-edit]'); await pg.wait_for_timeout(900)
        ok(await pg.input_value('#cost')=='1000','ฟอร์มแก้ไขมีต้นทุนเดิม')
        await pg.fill('#cost','1300'); ch=await pg.inner_text('#costHint'); ok('กำไร ฿200 (13%)' in ch,'คำนวณกำไรสด',ch)
        txt=await pg.inner_text('#itemLog')
        ok('ลงเมื่อ' in txt and 'iPhone · Safari' in txt and '฿1,500 → ฿1,290' in txt,'ประวัติผืน: วันที่ลง เครื่อง และราคาเก่า→ใหม่',txt)
        ok(any(x.get('action')=='get' and x.get('id')=='A-003' for x in LOG),'โหลดประวัติจาก silk-log',LOG)
        await pg.fill('#price','1200'); await pg.click('#save'); await pg.wait_for_timeout(2500)
        ev=[x for x in LOG if x.get('action')=='add']
        ok(ev and ev[-1]['ev']['a']=='edit' and 'price' in ev[-1]['ev'].get('f',[]) and ev[-1]['ev']['p']==[1500,1200],'แก้ราคาแล้วกดเสร็จ: บันทึกช่องที่แก้ + ราคาเก่า→ใหม่',ev[-1] if ev else LOG)
        cc=[x for x in LOG if x.get('action')=='cost']; ok(cc and cc[-1]['cost']==1300 and cc[-1]['id']=='A-003','บันทึกต้นทุนใหม่ไป silk-log',cc)
        await tab(pg,'stock'); await pg.select_option('select[data-stid="A-003"]','reserved'); await pg.wait_for_timeout(600)
        ev=[x for x in LOG if x.get('action')=='add']
        ok(ev and ev[-1]['ev']['a']=='status' and ev[-1]['ev']['to']=='reserved' and ev[-1]['ev'].get('dev'),'เปลี่ยนสถานะแล้วบันทึกประวัติพร้อมเครื่อง',ev)
        ok(not errs,'ประวัติผืน: ไม่มี error',errs)
        await pg.context.close()
    except Exception as e: ok(False,'ประวัติผืน',repr(e))
    # ค้นหาได้ทุกช่อง + สีใกล้เคียง
    try:
        RICH=[{"id":"C-1","code":"C-1","price":2500,"qty":1,"status":"ready","img_path":"a.jpg","extra_paths":[],"pattern":"ลายจี่เพชร","color_main":"แดง","silk":"ไหมจุล","tech":"มัดหมี่ 3 ตะกอ","dye":"สีเคมี","created_at":"2026-12-01"},
              {"id":"C-2","code":"C-2","price":3200,"qty":1,"status":"ready","img_path":"a.jpg","extra_paths":[],"pattern":"ลายนาค","color_main":"แดงเข้ม","silk":"ไหมบ้าน","tech":"มัดหมี่ 2 ตะกอ","dye":"สีธรรมชาติ","created_at":"2026-12-02"},
              {"id":"C-3","code":"C-3","price":1800,"qty":2,"status":"ready","img_path":"a.jpg","extra_paths":[],"pattern":"ลายกงสาย","color_main":"ชมพูเข้ม","silk":"ไหมจุล","tech":"มัดหมี่ 3 ตะกอ","dye":"สีเคมี","created_at":"2026-12-03"},
              {"id":"C-4","code":"C-4","price":2900,"qty":1,"status":"ready","img_path":"a.jpg","extra_paths":[],"pattern":"ลายใบไม้","color_main":"ฟ้า","silk":"ไหมจุล","tech":"มัดหมี่ 3 ตะกอ","dye":"สีเคมี","created_at":"2026-12-04"}]
        class M2(Mock):
            async def h(s,route):
                b2=json.loads(route.request.post_data or '{}')
                if b2.get('action')=='list': return await route.fulfill(status=200,content_type='application/json',body=json.dumps({"items":RICH,"sales":[],"patterns":[]}))
                return await Mock.h(s,route)
        m=M2(); pg,errs,dl=await page(b,m); await tab(pg,'stock')
        async def S(q):
            await pg.fill('#q',q); await pg.wait_for_timeout(250)
            return await pg.evaluate("[...document.querySelectorAll('#cards [data-card]')].map(e=>e.dataset.card)")
        ok(await S('3ตะกอ')==['C-1','C-3','C-4'] or sorted(await S('3ตะกอ'))==['C-1','C-3','C-4'],'ค้น 3ตะกอ',await S('3ตะกอ'))
        ok(await S('สามตะกอ')==await S('3 ตะกอ'),'สามตะกอ = 3 ตะกอ')
        ok(await S('ไหมบ้าน')==['C-2'],'ค้นไหมบ้าน',await S('ไหมบ้าน'))
        ok(await S('สีธรรมชาติ')==['C-2'],'ค้นสีธรรมชาติ',await S('สีธรรมชาติ'))
        ok(sorted(await S('ไหมจุล3ตะกอ'))==['C-1','C-3','C-4'],'พิมพ์ติดกัน ไหมจุล3ตะกอ',await S('ไหมจุล3ตะกอ'))
        ok(await S('ไม่เกิน2000')==['C-3'],'ค้นราคา ไม่เกิน2000',await S('ไม่เกิน2000'))
        ok(await S('ชุด')==['C-3'],'ค้นชุด (มีหลายผืน)')
        r=await S('แดง'); hd=await pg.evaluate("[...document.querySelectorAll('#cards .secth b')].map(e=>e.textContent)")
        ok(r[:2]==['C-1','C-2'] and 'C-3' in r[2:] and 'C-4' not in r,'ค้นแดง: สีแดงก่อน แล้วสีใกล้เคียง (ไม่รวมฟ้า)',r)
        ok(hd==['สีแดง','สีใกล้เคียงกับสีแดง'],'หัวข้อแยกส่วน สีแดง / สีใกล้เคียง',hd)
        r=await S('เลือดหมู'); ok(r and r[0]=='C-2','สีเรียกแบบชาวบ้าน เลือดหมู → แดงเข้ม',r)
        r=await S('แดง3ตะกอ'); ok(r[0]=='C-1' and 'C-2' not in r,'แดง + 3ตะกอ',r)
        await pg.fill('#q',''); await pg.fill('#sMin','2000'); await pg.fill('#sMax','3000'); await pg.wait_for_timeout(500)
        r=await pg.evaluate("[...document.querySelectorAll('#cards [data-card]')].map(e=>e.dataset.card)"); ok(sorted(r)==['C-1','C-4'],'ช่วงราคา 2000–3000',r)
        await pg.fill('#q','3ตะกอ'); await pg.wait_for_timeout(400); r=await pg.evaluate("[...document.querySelectorAll('#cards [data-card]')].map(e=>e.dataset.card)"); ok(sorted(r)==['C-1','C-4'],'ช่วงราคา + คำค้น',r)
        await pg.screenshot(path='/tmp/nc/stk_desk.png',clip={'x':0,'y':0,'width':1100,'height':420})
        await pg.click('#sPrClr'); await pg.wait_for_timeout(400); r=await pg.evaluate("document.querySelectorAll('#cards [data-card]').length"); ok(r==3,'ล้างช่วงราคา',r)
        await pg.set_viewport_size({'width':390,'height':800}); await pg.wait_for_timeout(300); await pg.screenshot(path='/tmp/nc/stk_mob.png',clip={'x':0,'y':0,'width':390,'height':520})
        ok(not errs,'ค้นหา: ไม่มี error',errs); await pg.context.close()
    except Exception as e: ok(False,'ค้นหา',repr(e))
    # พิมพ์ป้าย: รหัสค้างในเครื่อง + พิมพ์ซ้ำรหัสเดิม
    try:
        PI=[{"id":"A-110","code":"A-110","price":2590,"qty":1,"status":"ready","img_path":"a.jpg","extra_paths":[],"pattern":"ลายนาค","color_main":"ม่วงอ่อน","category":"ผ้าไหม","tech":"มัดหมี่ 3 ตะกอ","created_at":"2026-12-09"}]
        class M4(Mock):
            async def h(s,route):
                b2=json.loads(route.request.post_data or '{}'); s.calls.append(b2); a=b2.get('action')
                if a=='list': return await route.fulfill(status=200,content_type='application/json',body=json.dumps({"items":PI,"sales":[],"patterns":[]}))
                if a=='tagpeek': return await route.fulfill(status=200,content_type='application/json',body=json.dumps({"next":"A-208","used":207}))
                if a=='tagreserve': return await route.fulfill(status=200,content_type='application/json',body=json.dumps({"codes":["A-208"],"next":"A-209"}))
                return await route.fulfill(status=200,content_type='application/json',body='{"ok":true}')
        m=M4(); m.calls=[]; pg,errs,dl=await page(b,m)
        await pg.evaluate("localStorage.setItem('silkPP',JSON.stringify({next:'A-591',kind:'re'}))"); await pg.reload(); await pg.wait_for_timeout(1500)
        await tab(pg,'tag'); await pg.wait_for_timeout(800)
        v=await pg.input_value('#ppCode'); ok(v=='A-208','รหัสค้างในเครื่อง (A-591) ถูกแก้เป็นรหัสถัดไปจริง',v)
        ok(await pg.get_attribute('[data-ppkind="code"]','aria-selected')=='true','เปิดหน้ามาเป็นโหมดรหัสใหม่เสมอ')
        await pg.click('[data-ppkind="re"]'); await pg.fill('#ppCode','A-110'); await pg.wait_for_timeout(200)
        ok(await pg.input_value('#ppPrice')=='2590','พิมพ์ซ้ำ: ดึงราคาจากคลังให้', await pg.input_value('#ppPrice'))
        await pg.fill('#ppPrice','2790'); await pg.wait_for_timeout(200)
        t=await pg.evaluate("document.getElementById('ppRe').textContent"); ok('ไม่ตรงกับในคลัง' in t and await pg.locator('[data-reedit]').count()==1,'ราคาไม่ตรงคลัง เตือน + ปุ่มแก้ในคลัง',t)
        n0=len([c for c in m.calls if c.get('action')=='tagreserve'])
        await pg.click('#ppPrint'); await pg.wait_for_timeout(500)
        n1=len([c for c in m.calls if c.get('action')=='tagreserve']); sheet=await pg.evaluate("document.getElementById('ppSheet').textContent")
        ok(n1==n0 and 'A-110' in sheet and '2,790' in sheet,'พิมพ์ซ้ำไม่จองรหัสใหม่ พิมพ์รหัสเดิมราคาใหม่',[n0,n1,sheet[:40]])
        await pg.fill('#ppCode','A-300'); await pg.wait_for_timeout(200)
        ok(await pg.is_disabled('#ppPrint') and 'ยังไม่เคยใช้' in await pg.evaluate("document.getElementById('ppRe').textContent"),'รหัสที่ยังไม่เคยใช้ พิมพ์ซ้ำไม่ได้')
        await pg.click('[data-ppkind="code"]'); v=await pg.input_value('#ppCode'); ok(v=='A-208' and not await pg.is_disabled('#ppPrint'),'กลับโหมดรหัสใหม่ ได้รหัสถัดไปคืน',v)
        ok(not errs,'พิมพ์ซ้ำ: ไม่มี error',errs); await pg.context.close()
    except Exception as e: ok(False,'พิมพ์ซ้ำ',repr(e))
    # หาผืนที่ยังกรอกไม่ครบ + แก้ทีละผืนต่อกัน
    try:
        MI=[{"id":"D-1","code":"D-1","price":2500,"qty":1,"status":"ready","img_path":"a.jpg","extra_paths":[],"pattern":"","color_main":"แดง","category":"ผ้าไหม","size":"1 × 1.8 ม.","tech":"มัดหมี่ 3 ตะกอ","created_at":"2026-12-05"},
            {"id":"D-2","code":"D-2","price":2600,"qty":1,"status":"ready","img_path":"a.jpg","extra_paths":[],"pattern":"ลายนาค","color_main":"แดง","category":"ผ้าไหม","size":"1 × 1.8 ม.","tech":"มัดหมี่ 3 ตะกอ","created_at":"2026-12-04"},
            {"id":"D-3","code":"D-3","price":2700,"qty":1,"status":"ready","img_path":"a.jpg","extra_paths":[],"pattern":"","color_main":"","category":"ผ้าไหม","size":"1 × 1.8 ม.","tech":"ไม่ระบุ","created_at":"2026-12-03"}]
        class M3(Mock):
            async def h(s,route):
                b2=json.loads(route.request.post_data or '{}')
                if b2.get('action')=='list': return await route.fulfill(status=200,content_type='application/json',body=json.dumps({"items":MI,"sales":[],"patterns":["ลายนาค"]}))
                return await Mock.h(s,route)
        m=M3(); pg,errs,dl=await page(b,m)
        async def lg(route):
            b2=json.loads(route.request.post_data or '{}')
            await route.fulfill(status=200,content_type='application/json',body=json.dumps({"costs":{"D-2":1500}} if b2.get('action')=='costs' else {"ok":True,"log":[]}))
        await pg.route("**/functions/v1/silk-log",lg); await pg.reload(); await pg.wait_for_timeout(2500); await tab(pg,"stock")
        C="[...document.querySelectorAll('#cards [data-card]')].map(e=>e.dataset.card)"
        cnt=await pg.evaluate("[...document.querySelectorAll('#missCk .mk')].map(e=>e.textContent.replace(/\\s+/g,''))")
        ok(not any(x.startswith('ขนาด') for x in cnt) and any(x=='ชื่อลาย2' for x in cnt) and any(x=='ต้นทุน2' for x in cnt) and any(x=='เทคนิคการทอ1' for x in cnt),'นับผืนที่ขาดแต่ละข้อ',cnt)
        await pg.click('#missBox summary'); await pg.click('label:has([data-miss=pattern])'); await pg.wait_for_timeout(300)
        r=await pg.evaluate(C); ok(r==['D-1','D-3'],'ติ๊กยังไม่มีชื่อลาย',r)
        mz=await pg.evaluate("document.querySelector('#cards .mz').textContent"); ok('ชื่อลาย' in mz,'การ์ดบอกว่าขาดอะไร',mz)
        await pg.click('label:has([data-miss=tech])'); await pg.wait_for_timeout(300); r=await pg.evaluate(C); ok(r==['D-1','D-3'],'ติ๊กหลายข้อ = ขาดข้อใดข้อหนึ่ง',r)
        await pg.click('label:has([data-miss=pattern])'); await pg.wait_for_timeout(300); r=await pg.evaluate(C); ok(r==['D-3'],'เหลือแค่เทคนิค',r)
        await pg.click('label:has([data-miss=pattern])'); await pg.wait_for_timeout(300); await pg.locator('#missBox').screenshot(path='/tmp/nc/missbox.png')
        await pg.click('#missGo'); await pg.wait_for_timeout(700)
        rb=await pg.evaluate("document.querySelector('#runBar').textContent"); sv=await pg.evaluate("document.querySelector('#save').textContent")
        ok('1 / 2' in rb and 'ชื่อลาย' in rb and sv=='บันทึก แล้วไปผืนถัดไป','แก้ทีละผืน: แถบบอกลำดับและที่ขาด',[rb,sv])
        await pg.evaluate("scrollTo(0,0)"); await pg.wait_for_timeout(300); await pg.screenshot(path='/tmp/nc/runbar.png')
        hl=await pg.evaluate("[...document.querySelectorAll('#form .miss')].length"); ok(hl>=1,'ไฮไลต์ช่องที่ยังขาด',hl)
        await pg.click('#skip'); await pg.wait_for_timeout(700)
        rb=await pg.evaluate("document.querySelector('#runBar').textContent"); code=await pg.input_value('#code'); ok('2 / 2' in rb and code=='D-3','ข้าม ไปผืนถัดไป',[rb,code])
        await pg.fill('#pattern','นาค'); await pg.select_option('#tech','มัดหมี่ 3 ตะกอ'); await pg.click('#save'); await pg.wait_for_timeout(900)
        vis=await pg.evaluate("!document.querySelector('#t-stock').classList.contains('hide')"); ok(vis,'ผืนสุดท้ายบันทึกแล้วกลับหน้าคลัง',vis)
        saved=[c for c in m.calls if c.get('action')=='save']; ok(saved and saved[-1]['item']['pattern']=='ลายนาค','บันทึกผืนที่แก้จริง + เติมคำว่าลายให้ (นาค→ลายนาค)',len(saved))
        await pg.screenshot(path='/tmp/nc/miss.png',clip={'x':0,'y':0,'width':1100,'height':600})
        ok(not [e for e in errs if 'item' not in e],'หาผืนไม่ครบ: ไม่มี error',errs); await pg.context.close()
    except Exception as e: ok(False,'หาผืนไม่ครบ',repr(e))
    # ลงผ้าใหม่ต้องเลือกเทคนิคการทอ
    try:
        m=Mock(); pg,errs,dl=await page(b,m); await tab(pg,'new')
        await pg.set_input_files('#files','/home/claude/banphamaichonabot.github.io/apple-touch-icon.png'); await pg.wait_for_timeout(2500)
        ok(await pg.evaluate("document.querySelector('#tech').options[0].value===''"),'ช่องเทคนิคเริ่มว่าง')
        chips=await pg.evaluate("[...document.querySelectorAll('#sizeChips [data-len]')].map(b=>b.textContent+':'+b.getAttribute('aria-pressed'))")
        ok(chips==['ยาว 1.8 ม.:true','ยาว 1.9 ม.:false','ยาว 2.0 ม.:false'],'ขนาดผ้าเป็นตัวเลือก ยาว 1.8/1.9/2.0',chips)
        await pg.click('#sizeChips [data-len="1.9"]'); ok(await pg.input_value('#size')=='กว้าง 1 ม. ยาว 1.9 ม.','กดยาว 1.9 แล้วใส่ขนาดให้',await pg.input_value('#size'))
        await pg.fill('#size','กว้าง 1 ม. ยาว 2.0 ม.'); await pg.dispatch_event('#size','input'); ok(await pg.get_attribute('#sizeChips [data-len="2.0"]','aria-pressed')=='true','พิมพ์เองแล้วปุ่มตรงกัน')
        hid=await pg.evaluate("document.getElementById('szMeas').classList.contains('hide')"); ok(hid,'ผ้าไหมไม่มีช่องอก/ยาว')
        await pg.click('#catSeg [data-c="เสื้อผ้า"]'); await pg.wait_for_timeout(200)
        ok(not await pg.evaluate("document.getElementById('szMeas').classList.contains('hide')"),'เสื้อผ้ามีช่องอก/ยาว')
        await pg.click('#sizeChips [data-sz="M"]'); await pg.fill('#szChest','38'); await pg.fill('#szLen','26')
        v=await pg.input_value('#size'); ok(v=='M อก 38 นิ้ว ยาว 26 นิ้ว','รวม ไซซ์/อก/ยาว เข้าช่องขนาด',v)
        await pg.click('#sizeChips [data-sz="L"]'); v=await pg.input_value('#size'); ok(v=='L อก 38 นิ้ว ยาว 26 นิ้ว','เปลี่ยนไซซ์ไม่ลบอก/ยาว',v)
        await pg.click('#catSeg [data-c="ผ้าไหม"]'); await pg.wait_for_timeout(200)
        ok(await pg.input_value('#pattern')=='','ระบบไม่ใส่ชื่อลายให้เอง',await pg.input_value('#pattern'))
        await pg.evaluate("document.querySelector('#tech').value=''"); await pg.fill('#code','Z-901'); await pg.fill('#price','2500'); await pg.click('#save'); await pg.wait_for_timeout(500)
        st=await pg.inner_text('#saveSt'); ok('เทคนิคการทอ' in st,'ไม่เลือกเทคนิค บันทึกไม่ได้',st)
        ok(not any(c.get('action')=='save' for c in m.calls),'ยังไม่ส่งบันทึก')
        await pg.select_option('#tech','มัดหมี่ 3 ตะกอ'); await pg.click('#save'); await pg.wait_for_timeout(1500)
        ok(any(c.get('action')=='save' and c['item'].get('tech')=='มัดหมี่ 3 ตะกอ' for c in m.calls),'เลือกแล้วบันทึกได้',[c.get('action') for c in m.calls])
        await pg.context.close()
    except Exception as e: ok(False,'บังคับเทคนิค',repr(e))
    # 3 ปุ่มคัดลอกรูปทั้งหมด
    try:
        m=Mock(); pg,errs,dl=await page(b,m); await tab(pg,'stock')
        await pg.click('[data-card="A-001"] [data-open]'); await pg.wait_for_timeout(600)
        lab=await pg.inner_text('[data-shareall]'); ok('3 รูป' in lab,'ปุ่มบอกจำนวนรูป',lab)
        await pg.click('[data-shareall]'); await pg.wait_for_timeout(1500)
        ok(await pg.evaluate("!!document.querySelector('#shSt .hsetup a[href$=\"silkcopy.zip\"]')"),'ยังไม่ติดตั้งตัวช่วย: ขึ้นวิธีติดตั้งพร้อมลิงก์ดาวน์โหลด')
        await pg.evaluate("window.__dl=[];window.__nav=[];const o=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(!(this instanceof Element))return;const h=String(this.getAttribute('href')||'');if(this.download)__dl.push(this.download);else if(h.startsWith('silkcopy:'))__nav.push(h);else o.call(this)}")
        await pg.click('#shSt [data-hok]'); await pg.wait_for_timeout(2500)
        r=await pg.evaluate("[__dl,__nav]")
        ok(len(r[0])==3 and all(x.startswith('silk-') for x in r[0]),'ติดตั้งแล้ว: ดาวน์โหลดครบ 3 ไฟล์ชื่อ silk-…',r[0])
        ok(len(r[1])==1 and 'n=3' in r[1][0],'แล้วเรียกตัวช่วย silkcopy: ให้คัดลอก 3 ไฟล์ลงคลิปบอร์ด',r[1])
        ok(not errs,'ไม่มี error ตอนคัดลอกรูป',errs); await pg.close()
    except Exception as e: R['fail'].append('พัง #3: '+str(e)[:150])
    # 3b ลดราคา: แถบแดงบอกราคาเดิม → ราคาโปร + เลือกหลายผืนแล้วคัดลอกทีเดียว
    try:
        m=Mock(); m.promos=[{"id":1,"name":"ลดปีใหม่","mode":"pct","value":20,"active":True,"starts_at":"2020-01-01T00:00:00Z","ends_at":None,"items":[{"id":"A-003","price":1200}]}]
        pg,errs,dl=await page(b,m); await tab(pg,'stock'); await pg.wait_for_timeout(1500)
        src=await pg.evaluate("document.querySelector('[data-card=\"A-003\"] .ph img').src")
        ok(src.startswith('blob:'),'การ์ดสินค้าลดราคาใช้รูปแถบแดงราคาโปร',src[:40])
        ok(await pg.evaluate("document.querySelector('[data-card=\"A-001\"] .ph img').src.indexOf('blob:')<0"),'สินค้าไม่ลดราคาใช้รูปเดิม')
        await pg.click('#selBtn'); await pg.click('[data-card="A-001"] .ph'); await pg.click('[data-card="A-003"] .ph'); await pg.wait_for_timeout(200)
        await pg.evaluate("localStorage.setItem('silkCopyHelper','1');window.__dl=[];window.__nav=[];const o=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(!(this instanceof Element))return;const h=String(this.getAttribute('href')||'');if(this.download)__dl.push(this.download);else if(h.startsWith('silkcopy:'))__nav.push(h);else o.call(this)}")
        await pg.click('#selCopy'); await pg.wait_for_timeout(2500)
        r=await pg.evaluate("[__dl,__nav]"); ok(len(r[0])==2 and len(r[1])==1 and 'n=2' in r[1][0],'เลือก 2 ผืนแล้วกดคัดลอกครั้งเดียว: ส่ง 2 ไฟล์ให้ตัวช่วย',r)
        ok(not errs,'ไม่มี error ส่วนราคาโปร/คัดลอกหลายผืน',errs); await pg.close()
    except Exception as e: R['fail'].append('พัง #3b: '+str(e)[:150])
    # 4 ออเดอร์
    try:
        m=Mock(); pg,errs,dl=await page(b,m); await tab(pg,'web')
        t=await pg.evaluate("[...document.querySelectorAll('.ordf button')].map(b=>b.dataset.of+'='+b.querySelector('b').textContent).join(',')"); ok('todo=2' in t and 'other=1' in t,'หมวดออเดอร์นับถูก',t)
        ok(await pg.evaluate("!!document.querySelector('[data-o=W2] img[data-zoom]')"),'แสดงสลิปให้ตรวจ')
        await pg.click('[data-o=W2] [data-oa=copy]'); await pg.wait_for_timeout(400)
        clip=await pg.evaluate("navigator.clipboard.readText()"); ok('สมหญิง ใจดี' in clip and '0812345678' in clip and '40180' in clip and 'A-002' in clip and '2050' in clip,'คัดลอกไป VRich ครบ ชื่อ เบอร์ ที่อยู่ รายการ ยอด',clip)
        pg.dialog_answer=False; n0=len(m.calls); await pg.click('[data-o=W2] [data-oa=paid]'); await pg.wait_for_timeout(400)
        ok(not any(c.get('action')=='order_set' for c in m.calls[n0:]),'ยืนยันรับเงินต้องถามก่อน')
        pg.dialog_answer=True; await pg.click('[data-o=W2] [data-oa=paid]'); await pg.wait_for_timeout(600)
        ok(any(c.get('action')=='order_set' and c.get('status')=='paid' and c.get('id')=='W2' for c in m.calls),'ยืนยันรับเงินส่งคำสั่ง')
        await pg.fill('[data-o=W3] [data-trk]','TH555'); await pg.click('[data-o=W3] [data-oa=trk]'); await pg.wait_for_timeout(500)
        ok(any(c.get('tracking')=='TH555' for c in m.calls),'บันทึกเลขพัสดุ')
        await pg.click('[data-o=W3] [data-oa=vrich]'); await pg.wait_for_timeout(500); ok(any(c.get('status')=='vrich' for c in m.calls),'กดลง VRich แล้ว')
        await pg.click('[data-of=other]'); await pg.wait_for_timeout(300); ok(await pg.evaluate("!!document.querySelector('[data-o=W4]')"),'หมวดรอโอน/ยกเลิก')
        ok(not errs,'ไม่มี error หน้าออเดอร์',errs); await pg.close()
    except Exception as e: R['fail'].append('พัง #4: '+str(e)[:150])
    # 5 รีวิว + สถิติ + ตั้งค่า
    try:
        m=Mock(); pg,errs,dl=await page(b,m); await tab(pg,'web')
        await pg.click('[data-w=rev]'); await pg.wait_for_timeout(500)
        await pg.fill('[data-r="7"] [data-rep]','ขอบคุณค่ะ'); await pg.click('[data-r="7"] [data-ra=ok]'); await pg.wait_for_timeout(500)
        ok(any(c.get('action')=='review_set' and c.get('status')=='ok' and c.get('reply')=='ขอบคุณค่ะ' for c in m.calls),'อนุมัติรีวิวพร้อมคำตอบ')
        pg.dialog_answer=False; n0=len(m.calls); await pg.click('[data-r="7"] [data-ra=del]'); await pg.wait_for_timeout(400)
        ok(not any(c.get('action')=='review_del' for c in m.calls[n0:]),'ลบรีวิวต้องยืนยัน'); pg.dialog_answer=True
        await pg.click('[data-w=st]'); await pg.wait_for_timeout(600)
        st=await pg.evaluate("document.querySelector('#w-st').innerText")
        ok('15' in st and 'ลายจี่เพชร' in st and 'ลายลูกแก้ว' in st and 'A-001' in st,'สถิติ: ยอดดู ลายยอดนิยม คำค้นไม่เจอ (ตรงรหัสแม้ตัวเล็ก)',st[:200])
        await pg.click('[data-sd="7"]'); await pg.wait_for_timeout(400); ok(any(c.get('action')=='stats' and c.get('days')==7 for c in m.calls),'เปลี่ยนช่วงวันได้')
        await pg.click('[data-w=cfg]'); await pg.wait_for_timeout(500)
        await pg.fill('#cfgPP','0883539044'); await pg.dispatch_event('#cfgPP','input')
        ok('เลขบัญชีธนาคาร' in await pg.inner_text('#cfgPrev'),'ใส่เลข 10 หลัก เตือนเรื่องเลขบัญชี')
        await pg.check('#cfgOn'); pg.dialog_answer=False; dl.clear(); n0=len(m.calls); await pg.click('#cfgSave'); await pg.wait_for_timeout(400)
        ok(any('เบอร์มือถือ' in x for x in dl) and not any(c.get('action')=='checkout_save' for c in m.calls[n0:]),'เปิดระบบด้วยเลข 10 หลัก ต้องถามยืนยันก่อน',dl)
        pg.dialog_answer=True; await pg.fill('#cfgPP','004999058413351'); await pg.dispatch_event('#cfgPP','input')
        ok('รหัสร้านค้า' in await pg.inner_text('#cfgPrev'),'ใส่เลข 15 หลัก ขึ้นว่ารูปแบบถูก')
        m.fail['checkout_save']=(400,{"error":"promptpay"}); await pg.click('#cfgSave'); await pg.wait_for_timeout(500)
        ok('ไม่ถูกต้อง' in await pg.inner_text('#cfgErr'),'เซิร์ฟเวอร์ปฏิเสธเลข → แจ้ง')
        ok(not errs,'ไม่มี error รีวิว/สถิติ/ตั้งค่า',errs); await pg.close()
    except Exception as e: R['fail'].append('พัง #5: '+str(e)[:150])
    # 6 มือถือ: แถบแท็บไม่ล้น
    try:
        m=Mock(); pg,errs,dl=await page(b,m,390,844)
        ov=await pg.evaluate("(()=>{const t=document.querySelector('.tabs');return t.scrollWidth-t.clientWidth})()"); ok(ov<=1,'มือถือ: แถบ 6 แท็บไม่ล้นจอ',ov)
        lbl=await pg.evaluate("[...document.querySelectorAll('.tabs button span')].map(s=>s.scrollWidth<=s.clientWidth+1)"); ok(all(lbl),'มือถือ: ชื่อแท็บไม่ถูกตัด',lbl)
        await tab(pg,'web'); ok(not errs,'มือถือ: แท็บหน้าร้านไม่มี error',errs); await pg.close()
    except Exception as e: R['fail'].append('พัง #6: '+str(e)[:150])
    await b.close()
asyncio.run(main())
print(f"\nหน้าคลัง: ผ่าน {R['pass']} / ไม่ผ่าน {len(R['fail'])}")
for f in R['fail']: print('  ✗',f)
