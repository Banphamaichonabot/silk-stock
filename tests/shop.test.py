# ทดสอบหน้าร้านด้วยเบราว์เซอร์อัตโนมัติ + API จำลอง: python3 shop.test.py
import asyncio, json, re, os, subprocess, time
from playwright.async_api import async_playwright
SITE='/home/claude/banphamaichonabot.github.io'; PORT=8766
srv=subprocess.Popen(['python3','-m','http.server',str(PORT)],cwd=SITE,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); time.sleep(1)
BASE=f'http://localhost:{PORT}/index.html'
R={'pass':0,'fail':[]}
def ok(c,name,extra=None):
    if c: R['pass']+=1
    else: R['fail'].append(name+('' if extra is None else ' → '+str(extra)[:200]))
def crc16(s):
    c=0xFFFF
    for ch in s.encode():
        c^=ch<<8
        for _ in range(8): c=((c<<1)^0x1021) if c&0x8000 else c<<1; c&=0xFFFF
    return '%04X'%c
def tlv(s):
    i=0;o={}
    while i<len(s): t=s[i:i+2];n=int(s[i+2:i+4]);o[t]=s[i+4:i+4+n];i+=4+n
    return o
ITEMS=[{"id":"A-001","code":"A-001","price":3000,"qty":1,"category":"","pattern":"ลายจี่เพชร","color_main":"แดง","img_path":None,"extra_paths":[],"created_at":"2026-12-01","tech":"ไม่ระบุ","dye":"ไม่ระบุ"},
       {"id":"A-002","code":"A-002","price":2000,"qty":2,"category":"","pattern":"ลายกงสาย","color_main":"ทอง","img_path":None,"extra_paths":[],"created_at":"2026-12-02","sale_price":1500,"sale_name":"ลดปีใหม่","sale_ends":None}]
class Mock:
    def __init__(s,on=True): s.on=on; s.calls=[]; s.status='pending'; s.reviews=[{"id":1,"name":"คุณน้อย","body":"ผ้าสวยมาก","rating":5,"item_id":"A-001","reply":"ขอบคุณค่ะ","created_at":"2026-12-05T10:00:00Z"}]
    async def h(s,route):
        b=json.loads(route.request.post_data or '{}'); a=b.get('action'); s.calls.append(b)
        st=200
        if a=='shop': d={"items":ITEMS,"shop":{},"checkout":{"on":s.on,"ship":50,"hold":15}}
        elif a=='reviews': d={"reviews":s.reviews}
        elif a=='review_add': d={"ok":True}
        elif a=='order_create':
            items=[{"id":x['id'],"n":x['n'],"price":next(i.get('sale_price') or i['price'] for i in ITEMS if i['id']==x['id']),"name":"ทดสอบ"} for x in b['items']]
            tot=sum(x['price']*x['n'] for x in items)+50
            d={"id":"W2612070AAA","token":"tok123","items":items,"total":tot,"ship":50,"status":"pending","expires_at":"2099-01-01T00:00:00Z","promptpay":"004999000000001","test":False}
        elif a=='order_slip': d={"id":"W2612070AAA","total":3050,"status":"review","note":"manual","items":[],"ship":50}
        elif a=='order_get': d={"id":"W2612070AAA","total":3050,"status":s.status,"items":[{"id":"A-001","n":1,"price":3000,"name":"ทดสอบ"}],"ship":50,"expires_at":"2099-01-01T00:00:00Z","promptpay":"004999000000001","tracking":"TH999" if s.status=='shipped' else None}
        else: d={"ok":True}
        await route.fulfill(status=st,content_type='application/json',body=json.dumps(d))
async def page(b,mock,w=1280,h=900,init=None,url=BASE):
    pg=await b.new_page(viewport={'width':w,'height':h}); errs=[]; pg.set_default_timeout(6000)
    pg.on('pageerror',lambda e:errs.append(str(e)))
    await pg.route('**/functions/v1/silk-api',mock.h)
    async def lg(route):  # silk-log: action shop ตอบแบบเดียวกับ silk-api (หน้าเว็บใช้ตัวนี้ก่อน)
        b2=json.loads(route.request.post_data or '{}')
        if b2.get('action')=='shop': return await mock.h(route)
        await route.fulfill(status=200,content_type='application/json',body='{"works":[]}')
    await pg.route('**/functions/v1/silk-log',lg)
    await pg.route(re.compile(r'.*(maps\.google|googleapis|gstatic|tiktok|facebook|fbcdn).*'),lambda r:r.abort())
    await pg.route(re.compile(r'.*cdn\.jsdelivr\.net.*'),lambda r:r.abort())
    await pg.route('**/qrcode.min.js',lambda r:r.fulfill(path='/tmp/pp/node_modules/qrcode-generator/qrcode.js'))
    if init: await pg.add_init_script(init)
    await pg.goto(url); await pg.wait_for_timeout(2200)
    return pg,errs
CLEAN="try{localStorage.clear()}catch(e){}"
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch()
    try:
        # 1 โหลดหน้า ไม่มี error ทั้งคอมและมือถือ
        for w in (1280,390):
            m=Mock(); pg,errs=await page(b,m,w,init=CLEAN)
            ok(not errs,f'โหลดหน้าไม่มี error ({w}px)',errs)
            n=await pg.evaluate("document.querySelectorAll('[data-open],.item').length")
            ok(n>0,f'มีสินค้าขึ้นหน้าเว็บ ({w}px)',n)
            # nav ไม่ทับกัน
            ov=await pg.evaluate("""(()=>{const r=[...document.querySelectorAll('.nav a, .nav button')].filter(e=>e.offsetParent).map(e=>e.getBoundingClientRect());let o=0;for(let i=0;i<r.length;i++)for(let j=i+1;j<r.length;j++){const a=r[i],c=r[j];if(a.left<c.right-1&&c.left<a.right-1&&a.top<c.bottom-1&&c.top<a.bottom-1)o++}return o})()""")
            ok(ov==0,f'เมนูด้านบนไม่ทับกัน ({w}px)',ov)
            await pg.close()
        m=Mock(); pg,errs=await page(b,m,init=CLEAN)
    except Exception as e:
        R['fail'].append('พังกลางคัน # 1 โหลดหน้า ไม่มี error ทั้งคอมและมือถือ: '+str(e).split(chr(10))[0][:150])
        try: await pg.close()
        except Exception: pass
    try:
        # 2 ราคาโปร
        html=await pg.content(); ok('1,500' in html and '2,000' in html,'แสดงราคาโปรคู่ราคาเดิม')
    except Exception as e:
        R['fail'].append('พังกลางคัน # 2 ราคาโปร: '+str(e).split(chr(10))[0][:150])
        try: await pg.close()
        except Exception: pass
    try:
        # 3 ไม่ระบุ ไม่ขึ้น
        await pg.goto(BASE+'#p/A-001'); await pg.wait_for_timeout(1200)
        det=await pg.evaluate("document.querySelector('#sheet').innerText")
        ok('ไม่ระบุ' not in det,'หน้าสินค้าไม่แสดง "ไม่ระบุ"')
        ok(any(c.get('action')=='track' and c.get('kind')=='view' for c in m.calls),'นับยอดเปิดดูสินค้า')
        ok(await pg.evaluate("!document.querySelector('#dNow').hidden"),'ปุ่มซื้อเลยแสดงตอนเปิดระบบ')
    except Exception as e:
        R['fail'].append('พังกลางคัน # 3 ไม่ระบุ ไม่ขึ้น: '+str(e).split(chr(10))[0][:150])
        try: await pg.close()
        except Exception: pass
    try:
        # 4 ใส่ตะกร้า
        await pg.click('#dCart'); await pg.wait_for_timeout(300)
        ok(await pg.evaluate("JSON.parse(localStorage.silkCart).length")==1,'ใส่ตะกร้าแล้วบันทึก')
        ok(any(c.get('kind')=='cart' for c in m.calls),'นับยอดใส่ตะกร้า')
        badge=await pg.evaluate("document.querySelector('#cartN').textContent"); ok(badge=='1','ตัวเลขบนปุ่มตะกร้า',badge)
        await pg.keyboard.press('Escape'); await pg.goto(BASE+'#'); await pg.wait_for_timeout(500)
    except Exception as e:
        R['fail'].append('พังกลางคัน # 4 ใส่ตะกร้า: '+str(e).split(chr(10))[0][:150])
        try: await pg.close()
        except Exception: pass
    try:
        # 5 ค้นหา
        x0=await pg.evaluate("document.querySelector('.nav').getBoundingClientRect().left")
        await pg.click('#searchBtn'); await pg.wait_for_timeout(700)
        x1=await pg.evaluate("document.querySelector('.nav').getBoundingClientRect().left")
        ok(abs(x0-x1)<1,'เปิดค้นหาแล้วหน้าเว็บไม่ขยับ',(x0,x1))
        await pg.fill('#srchIn','กงสาย'); await pg.wait_for_timeout(400)
        ok(await pg.evaluate("document.querySelectorAll('#srchRes a').length")==1,'ค้นหาเจอสินค้า')
        ok(await pg.evaluate("document.querySelector('#srch .box').classList.contains('wide')"),'ผลค้นหาเป็นการ์ดใหญ่')
        await pg.fill('#srchIn','ลายลูกแก้วสีม่วงทอง'); await pg.wait_for_timeout(1800)
        ok(any(c.get('kind')=='search0' for c in m.calls),'นับคำค้นที่ไม่เจอ')
        await pg.click('#searchBtn'); await pg.wait_for_timeout(800)
        ok(await pg.evaluate("document.querySelector('#srch').hidden"),'กดปุ่มค้นหาซ้ำแล้วปิด')
    except Exception as e:
        R['fail'].append('พังกลางคัน # 5 ค้นหา: '+str(e).split(chr(10))[0][:150])
        try: await pg.close()
        except Exception: pass
    try:
        # 6 ตะกร้า + ส่ง Messenger
        await pg.evaluate("window.__cartAPI.open()"); await pg.wait_for_timeout(500)
        href=await pg.evaluate("(document.querySelector('#cartSend').dispatchEvent(new PointerEvent('pointerdown')),document.querySelector('#cartSend').href)")
        ok(('m.me' in href or 'facebook.com/messages' in href) and 'A-001' in __import__('urllib.parse').parse.unquote(href),'ลิงก์ Messenger มีรายการในตะกร้า',href[:120])
        ok(await pg.evaluate("!document.querySelector('#coGo').hidden"),'ปุ่มจ่ายด้วย QR ในตะกร้า')
    except Exception as e:
        R['fail'].append('พังกลางคัน # 6 ตะกร้า + ส่ง Messenger: '+str(e).split(chr(10))[0][:150])
        try: await pg.close()
        except Exception: pass
    try:
        # 7 สั่งซื้อ: ตรวจข้อมูล
        await pg.click('#coGo'); await pg.wait_for_timeout(400)
        await pg.check('#coOk'); await pg.click('#coNext'); await pg.wait_for_timeout(300)
        fe=await pg.evaluate("[...document.querySelectorAll('.co .fe')].filter(e=>e.textContent).map(e=>e.dataset.fe)")
        ok(set(['coName','coPhone','coLine','coZip'])<=set(fe),'ฟอร์มว่าง ฟ้องทุกช่องที่ต้องกรอก',fe)
        ok(not any(c.get('action')=='order_create' for c in m.calls),'ข้อมูลไม่ครบ ไม่ส่งออเดอร์')
        await pg.fill('#coName','สมหญิง ใจดี'); await pg.type('#coPhone','0812345'); await pg.fill('#coLine','บ้านสวย')
        await pg.type('#coZip','40180'); await pg.wait_for_timeout(900); await pg.click('#coNext'); await pg.wait_for_timeout(300)
        msg=await pg.evaluate("Object.fromEntries([...document.querySelectorAll('.co .fe')].map(e=>[e.dataset.fe,e.textContent]))")
        ok('10 หลัก' in msg.get('coPhone',''),'เบอร์ไม่ครบ 10 หลักฟ้อง',msg)
        ok('บ้านเลขที่' in msg.get('coLine',''),'ไม่มีบ้านเลขที่ฟ้อง',msg)
        ok('ตำบล' in msg.get('coArea',''),'ยังไม่เลือกตำบลฟ้อง',msg)
        opts=await pg.evaluate("document.querySelector('#coArea').options.length"); ok(opts==9,'รหัส 40180 มีตำบลให้เลือก 8 ตำบล',opts)
        await pg.fill('#coZip','99999'); await pg.dispatch_event('#coZip','input'); await pg.wait_for_timeout(500)
        ok('ไม่พบ' in await pg.evaluate("document.querySelector('[data-fe=coZip]').textContent"),'รหัสไปรษณีย์ที่ไม่มีจริงฟ้อง')
        await pg.fill('#coZip',''); await pg.type('#coZip','10200'); await pg.wait_for_timeout(400)
        a=await pg.evaluate("[...document.querySelector('#coArea').options].map(o=>o.textContent).join('|')"); ok('แขวง' in a and 'เขต' in a,'กรุงเทพฯ ใช้แขวง/เขต',a[:80])
        await pg.fill('#coZip',''); await pg.type('#coZip','40180'); await pg.wait_for_timeout(400)
        await pg.focus('#coPhone'); await pg.keyboard.press('End'); await pg.keyboard.type('678'); await pg.fill('#coLine','12 หมู่ 3'); await pg.select_option('#coArea','5'); await pg.evaluate("(()=>{const e=document.querySelector('#coPhone');e.focus();e.setSelectionRange(4,4)})()"); await pg.keyboard.press('Backspace'); await pg.keyboard.type('2'); ok(await pg.input_value('#coPhone')=='081-234-5678','แก้ตัวเลขกลางเบอร์ เคอร์เซอร์ไม่กระโดด',await pg.input_value('#coPhone'))
        await pg.click('#coNext'); await pg.wait_for_timeout(1500)
        0 and print('DBG7',await pg.evaluate("document.querySelector('#coErr')?.textContent"),await pg.evaluate("[...document.querySelectorAll('.co .fe')].map(e=>e.dataset.fe+':'+e.textContent).join('|')"),await pg.input_value('#coPhone'),await pg.input_value('#coArea'))
        oc=[c for c in m.calls if c.get('action')=='order_create']
        ok(len(oc)==1 and oc[0]['phone']=='0812345678','ส่งเบอร์เป็นตัวเลขล้วน 10 หลัก',oc[-1:] )
        ok(oc and oc[0]['addr']=='12 หมู่ 3 ต.ศรีบุญเรือง อ.ชนบท จ.ขอนแก่น 40180','ที่อยู่ประกอบครบ',oc[0]['addr'] if oc else None)
    except Exception as e:
        R['fail'].append('พังกลางคัน # 7 สั่งซื้อ: ตรวจข้อมูล: '+str(e).split(chr(10))[0][:150])
        try: await pg.close()
        except Exception: pass
    try:
        # 8 QR
        payload=await pg.evaluate("window.__ppPayload('004999000000001',3050)")
        t=tlv(payload); ok(t.get('54')=='3050.00' and t.get('29','').endswith('0315004999000000001') and t.get('01')=='12','QR มียอดเงินและเลขพร้อมเพย์ถูก',t)
        ok(payload[-4:]==crc16(payload[:-4]),'QR checksum ถูกต้อง')
        ok(tlv(await pg.evaluate("window.__ppPayload('0812345678',1)"))['29'].endswith('01130066812345678'),'QR แบบเบอร์โทรถูกต้อง')
        ok(await pg.evaluate("!!document.querySelector('.co .qr svg')"),'หน้าจ่ายเงินแสดง QR')
    except Exception as e:
        R['fail'].append('พังกลางคัน # 8 QR: '+str(e).split(chr(10))[0][:150])
        try: await pg.close()
        except Exception: pass
    try:
        # 9 แนบสลิป
        await pg.set_input_files('#coSlip',SITE+'/apple-touch-icon.png'); await pg.wait_for_timeout(1500)
        ok(any(c.get('action')=='order_slip' and str(c.get('slip','')).startswith('data:image/jpeg') for c in m.calls),'ส่งสลิปเป็นรูป')
        ok('รอร้านตรวจสลิป' in await pg.evaluate("document.querySelector('.co').innerText"),'หน้าหลังแนบสลิป')
        ok(await pg.evaluate("JSON.parse(localStorage.silkCart||'[]').length")==0,'จ่ายแล้วล้างตะกร้า')
        ok(await pg.evaluate("JSON.parse(localStorage.silkOrders)[0].id")=='W2612070AAA','บันทึกออเดอร์ไว้ติดตาม')
        await pg.close()
    except Exception as e:
        R['fail'].append('พังกลางคัน # 9 แนบสลิป: '+str(e).split(chr(10))[0][:150])
        try: await pg.close()
        except Exception: pass
    try:
        # 10 ซื้อเลย ไม่ยุ่งตะกร้า
        m=Mock(); pg,errs=await page(b,m,390,844,init="localStorage.clear();localStorage.setItem('silkCart',JSON.stringify([{id:'A-002',n:1}]));localStorage.setItem('silkShip',JSON.stringify({name:'สมหญิง ใจดี',phone:'0812345678',line:'12 หมู่ 3',zip:'40180',area:'ศรีบุญเรือง|ชนบท|ขอนแก่น'}))",url=BASE+'#p/A-001')
        await pg.click('#dNow'); await pg.wait_for_timeout(1500)
        sm=await pg.evaluate("document.querySelector('.co .sum').innerText"); ok('×1' in sm and sm.count('×')==1,'ซื้อเลย: มีแค่ผืนนั้น',sm)
        ok(await pg.evaluate("document.querySelector('#coArea').value")!='', 'จำที่อยู่เดิมและตำบลไว้ให้')
        await pg.check('#coOk'); await pg.click('#coNext'); await pg.wait_for_timeout(1500)
        oc=[c for c in m.calls if c.get('action')=='order_create']; ok(oc and oc[0]['items']==[{'id':'A-001','n':1}],'ซื้อเลยส่งเฉพาะผืนนั้น',oc)
        await pg.set_input_files('#coSlip',SITE+'/apple-touch-icon.png'); await pg.wait_for_timeout(1500)
        ok(await pg.evaluate("JSON.parse(localStorage.silkCart).length")==1,'ซื้อเลยแล้วตะกร้าเดิมยังอยู่')
        ok(not errs,'ไม่มี error ระหว่างซื้อเลย',errs)
        await pg.close()
    except Exception as e:
        R['fail'].append('พังกลางคัน # 10 ซื้อเลย ไม่ยุ่งตะกร้า: '+str(e).split(chr(10))[0][:150])
        try: await pg.close()
        except Exception: pass
    try:
        # 11 ร้านยกเลิกระหว่างรอโอน
        m=Mock(); pg,errs=await page(b,m,init="localStorage.clear();localStorage.setItem('silkCart',JSON.stringify([{id:'A-001',n:1}]));localStorage.setItem('silkShip',JSON.stringify({name:'สมหญิง ใจดี',phone:'0812345678',line:'12 หมู่ 3',zip:'40180',area:'ศรีบุญเรือง|ชนบท|ขอนแก่น'}))")
        await pg.evaluate("window.__cartAPI.open()"); await pg.click('#coGo'); await pg.wait_for_timeout(600); await pg.check('#coOk'); await pg.click('#coNext'); await pg.wait_for_timeout(1200)
        m.status='cancelled'; await pg.wait_for_timeout(16500)
        ok('ร้านยกเลิกการจองแล้ว' in await pg.evaluate("document.querySelector('.co').innerText"),'ร้านยกเลิก → ลูกค้าเห็นทันที (ไม่เกิน 15 วิ)')
        await pg.close()
    except Exception as e:
        R['fail'].append('พังกลางคัน # 11 ร้านยกเลิกระหว่างรอโอน: '+str(e).split(chr(10))[0][:150])
        try: await pg.close()
        except Exception: pass
    try:
        # 12 ลิงก์ติดตามออเดอร์
        m=Mock(); m.status='shipped'; pg,errs=await page(b,m,init=CLEAN,url=BASE+'#order=W2612070AAA.tok123'); await pg.wait_for_timeout(1200)
        t=await pg.evaluate("document.querySelector('.co').innerText"); ok('ส่งแล้ว' in t and 'TH999' in t,'ลิงก์ติดตามแสดงสถานะ+เลขพัสดุ',t[:100])
        await pg.close()
    except Exception as e:
        R['fail'].append('พังกลางคัน # 12 ลิงก์ติดตามออเดอร์: '+str(e).split(chr(10))[0][:150])
        try: await pg.close()
        except Exception: pass
    try:
        # 13 รีวิว
        m=Mock(); pg,errs=await page(b,m,init=CLEAN)
        ok('ผ้าสวยมาก' in await pg.evaluate("document.querySelector('#rvList').innerText"),'แสดงรีวิวที่อนุมัติ')
        ok('5.0' in await pg.evaluate("document.querySelector('#rvScore').innerText"),'คะแนนเฉลี่ย')
        await pg.click('#rvWrite'); await pg.click('#rvSend'); ok('ดาว' in await pg.inner_text('#rvErr'),'รีวิวไม่ให้ดาวฟ้อง')
        await pg.click('#rvStars button[data-r="4"]'); await pg.fill('#rvName','ทดสอบ'); await pg.fill('#rvBody','ผ้าดีมากค่ะ'); await pg.click('#rvSend'); await pg.wait_for_timeout(500)
        rc=[c for c in m.calls if c.get('action')=='review_add']; ok(rc and rc[0]['rating']==4 and rc[0]['hp']=='','ส่งรีวิวพร้อมดาวที่เลือก',rc)
        ok('ขอบคุณ' in await pg.evaluate("document.querySelector('#rvDlg').innerText"),'ขึ้นข้อความขอบคุณ')
        await pg.evaluate("document.querySelector('#rvDlg').close()")
    except Exception as e:
        R['fail'].append('พังกลางคัน # 13 รีวิว: '+str(e).split(chr(10))[0][:150])
        try: await pg.close()
        except Exception: pass
    try:
        # 14 วิธีสั่งซื้อ + FAQ + footer
        ok(await pg.evaluate("!document.querySelector('#howSeg').hidden"),'ปุ่มสลับวิธีสั่งซื้อ (ระบบเปิด)')
        await pg.click('[data-how=web]'); await pg.wait_for_timeout(900); ok(await pg.evaluate("!document.querySelector('[data-howp=web]').hidden && document.querySelector('[data-howp=fb]').hidden"),'สลับไปวิธีสั่งในเว็บ')
        ok(await pg.evaluate("document.querySelectorAll('#faq details').length")==6,'FAQ 6 ข้อ (รวมนโยบาย)', await pg.evaluate("document.querySelectorAll('#faq details').length"))
        ok('ลิขสิทธิ์' in await pg.evaluate("document.querySelector('footer').innerText"),'ข้อความลิขสิทธิ์ท้ายเว็บ')
        await pg.close()
    except Exception as e:
        R['fail'].append('พังกลางคัน # 14 วิธีสั่งซื้อ + FAQ + footer: '+str(e).split(chr(10))[0][:150])
        try: await pg.close()
        except Exception: pass
    try:
        # 15 ระบบปิด
        m=Mock(on=False); pg,errs=await page(b,m,init=CLEAN,url=BASE+'#p/A-001')
        ok(await pg.evaluate("document.querySelector('#dNow').hidden"),'ระบบปิด: ไม่มีปุ่มซื้อเลย')
        ok(await pg.evaluate("document.querySelector('#coGo').hidden && document.querySelector('#howSeg').hidden"),'ระบบปิด: ไม่มีปุ่ม QR และไม่มีแท็บวิธีสั่งในเว็บ')
        await pg.close()
    except Exception as e:
        R['fail'].append('พังกลางคัน # 15 ระบบปิด: '+str(e).split(chr(10))[0][:150])
        try: await pg.close()
        except Exception: pass
    try:
        # 16 หน้า finder
        m=Mock(); pg,errs=await page(b,m,init=CLEAN,url=BASE+'#finder')
        ok(await pg.evaluate("document.body.classList.contains('fd-mode') && !!document.querySelector('#fdDrop')"),'หน้าค้นหาลายจากรูปเปิดได้')
        ok(not errs,'หน้า finder ไม่มี error',errs)
    except Exception as e:
        R['fail'].append('พังกลางคัน # 16 หน้า finder: '+str(e).split(chr(10))[0][:150])
        try: await pg.close()
        except Exception: pass
    try:
        # 17 รีเฟรชแล้วอยู่บนสุด + กดเมนูไม่ต่อ #
        m=Mock(); pg,errs=await page(b,m,390,844,init=CLEAN)
        await pg.evaluate("document.querySelector('footer a[href=\"#faq\"]').click()")
        await pg.wait_for_timeout(1200)
        y=await pg.evaluate("scrollY"); ok(y>500 and '#' not in pg.url,'กดเมนูแล้วเลื่อนไปส่วนนั้น และไม่ต่อ # ท้ายลิงก์',(y,pg.url))
        await pg.goto(BASE+'#how'); await pg.wait_for_timeout(1500)
        ok(await pg.evaluate("scrollY")>300,'เปิดลิงก์ #how ครั้งแรก ยังพาไปส่วนนั้นได้')
        await pg.reload(); await pg.wait_for_timeout(2500)
        y=await pg.evaluate("scrollY"); ok(y<5 and '#how' not in pg.url,'รีเฟรชแล้วกลับขึ้นบนสุด',(y,pg.url))
        await pg.goto(BASE+'#p/A-001'); await pg.wait_for_timeout(800); await pg.reload(); await pg.wait_for_timeout(1500)
        ok(await pg.evaluate("document.querySelector('#sheet').classList.contains('open')"),'รีเฟรชหน้าสินค้า ยังเปิดสินค้าเดิม')
        ok(not errs,'ไม่มี error ตอนรีเฟรช',errs)
        await pg.close()
    except Exception as e:
        R['fail'].append('พังกลางคัน # 17: '+str(e).split(chr(10))[0][:150])
    try:
        # 18 ด่านตรวจว่าเป็นผ้าไหมก่อนจำแนก + ปุ่มบังคับจำแนก
        STUB="""window.SilkPattern=(function(){const D=8,e=i=>{const a=new Float32Array(D);a[i]=1;return a};
          return{tag:()=>'t',toImage:async()=>{const c=document.createElement('canvas');c.width=c.height=8;return c},
            analyse:async(c)=>({emb:e(0),probs:(c&&c.width===256)?(window.__T=(window.__T||0)+1,window.__T%3?[.8,.1,.1]:[.1,.7,.2]):[1,0,0]}),meta:{labels:['จี่เพชร','กงสาย','นาค']},predict:async()=>({model:[{pattern:'จี่เพชร',p:.85}],emb:window.__Q==='silk'?e(0):e(3)}),
            embToB64:a=>Array.from(a).join(','),b64ToEmb:s=>Float32Array.from(s.split(',').map(Number)),
            ...(window.__Q==='mix'?{regions:async()=>({cols:2,rows:2,cells:[{x:0,y:0,pattern:'จี่เพชร',p:.9},{x:1,y:0,pattern:'จี่เพชร',p:.8},{x:0,y:1,pattern:'กงสาย',p:.85},{x:1,y:1,pattern:'กงสาย',p:.7}],parts:[{pattern:'จี่เพชร',n:2,share:.5,p:.85},{pattern:'กงสาย',n:2,share:.5,p:.78}],mixed:true}),
              judge:(r,g)=>({pattern:'ลายหมี่ประยุกต์',applied:true,why:'new',p:.2,parts:g?g.parts:[]})}:{})}})();"""
        for kind in ('junk','silk','err','mix'):
            m=Mock(); pg=await b.new_page(viewport={'width':1280,'height':900}); errs=[]; pg.set_default_timeout(6000)
            pg.on('pageerror',lambda e:errs.append(str(e)))
            await pg.route('**/functions/v1/silk-api',m.h)
            await pg.route(re.compile(r'.*(maps\.google|googleapis|gstatic|tiktok|facebook|fbcdn|jsdelivr).*'),lambda r:r.abort())
            await pg.route('**/silk-stock/pattern.js*',lambda r:r.fulfill(content_type='text/javascript',body=STUB))
            G={'junk':'async()=>0.10','silk':'async()=>0.30','mix':'async()=>0.30','err':'async()=>{throw new Error("offline")}'}[kind]
            await pg.add_init_script(CLEAN+f";window.__Q='{kind}';window.__silkGate={G}")
            await pg.goto(BASE+'#finder'); await pg.wait_for_timeout(1800)
            await pg.evaluate("window.__SILK_ALL=[1,2,3,4,5,6].map(i=>({id:'A-00'+i,name:'ผ้า '+i,price:1000,_stock:true,status:'ready',patName:'ลายจี่เพชร',images:['data:image/gif;base64,R0lGODlhAQABAAAAACw=']}))")
            await pg.set_input_files('#fdFile',{'name':'x.png','mimeType':'image/png','buffer':bytes.fromhex('89504e470d0a1a0a0000000d4948445200000001000000010806000000'+'1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082')})
            await pg.wait_for_timeout(1500)
            nf=await pg.evaluate("!!document.querySelector('#fdSide .fd-nf')")
            if kind=='junk':
                ok(nf,'รูปที่ไม่ใช่ผ้า: ขึ้นว่ารูปนี้ไม่น่าใช่ผ้าไหม ไม่แสดงชื่อลาย')
                ok(await pg.evaluate("!document.querySelector('#fdSide .fd-bars')"),'รูปที่ไม่ใช่ผ้า: ยังไม่โชว์เปอร์เซ็นต์ลาย')
                await pg.click('#fdForce'); await pg.wait_for_timeout(900)
                ok(await pg.evaluate("!!document.querySelector('#fdSide .fd-bars') && /จี่เพชร/.test(document.querySelector('#fdSide h3').textContent)"),'กด "เป็นผ้าไหม ลองดูลายต่อ" แล้วจำแนกลายต่อได้')
                ok(await pg.evaluate("document.querySelectorAll('.fd-sim a').length")>0,'บังคับจำแนกแล้วมีผืนที่คล้ายกันขึ้น')
            elif kind=='silk':
                ok(not nf and await pg.evaluate("!!document.querySelector('#fdSide .fd-bars')"),'รูปผ้าไหม: ผ่านขั้นที่ 1 แล้วจำแนกลายทันที')
                ok(await pg.evaluate("!!document.querySelector('#fdSide .fd-ok')"),'ผลแสดงว่าตรวจแล้วเป็นผ้า')
                await pg.click('#fdSide .fd-mapbtn'); await pg.wait_for_timeout(1200)
                ok(await pg.evaluate("!!document.querySelector('#fdPh canvas.fd-map')"),'กดดูช่องลาย: ระบายสีทับบนรูป')
                leg=await pg.evaluate("document.querySelector('#fdSide .fd-legend').innerText")
                ok('จี่เพชร' in leg and 'กงสาย' in leg and 'ช่อง' in leg,'มีคำอธิบายสีว่าแต่ละสีเป็นลายไหน กี่ช่อง',leg[:100])
                await pg.click('#fdSide .fd-mapbtn'); await pg.wait_for_timeout(300)
                ok(await pg.evaluate("!document.querySelector('#fdPh canvas.fd-map')&&document.querySelector('#fdSide .fd-legend').hidden"),'กดอีกครั้งซ่อนช่องลาย')
            elif kind=='mix':
                await pg.wait_for_timeout(900)
                ok(await pg.evaluate("/ลายหมี่ประยุกต์/.test(document.querySelector('#fdSide h3').textContent)"),'ไม่ใกล้ลายไหนเกิน 30%: สรุปเป็นลายหมี่ประยุกต์')
                bars=await pg.evaluate("document.querySelector('#fdSide .fd-bars').innerText")
                ok('จี่เพชร' in bars and 'กงสาย' in bars,'ลายหมี่ประยุกต์: บอกส่วนที่คล้ายแต่ละลาย',bars[:80])
                ok(await pg.evaluate("!!document.querySelector('#fdPh canvas.fd-map')"),'ลายหมี่ประยุกต์: เปิดแผนที่ช่องลายบนรูปให้เอง')
            else:
                ok(not nf and await pg.evaluate("!!document.querySelector('#fdSide .fd-bars')"),'โหลดโมเดลขั้นที่ 1 ไม่ได้: ข้ามไปดูลายตามปกติ ไม่ค้าง')
            if kind=='silk':
                c=await pg.evaluate("(()=>{const m=document.querySelector('#fdMain').getBoundingClientRect();return Math.round((m.top+m.bottom)/2-(56+(innerHeight-56)/2))})()")
                ok(abs(c)<=40,'คอม: ทำงานเสร็จแล้วรูปกับผลอยู่กลางจอ',c)
                await pg.set_viewport_size({'width':390,'height':844}); await pg.evaluate("scrollTo(0,0)")
                await pg.set_input_files('#fdFile',{'name':'y.png','mimeType':'image/png','buffer':bytes.fromhex('89504e470d0a1a0a0000000d4948445200000001000000010806000000'+'1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082')})
                await pg.wait_for_timeout(2200)
                t=await pg.evaluate("document.querySelector('#fdSide').getBoundingClientRect().top")
                ok(0<=t<=300,'มือถือ: ทำงานเสร็จแล้วเลื่อนลงไปที่ผลเอง',t)
            ok(not errs,f'ด่านตรวจผ้าไม่มี error ({kind})',errs)
            await pg.close()
    except Exception as e:
        R['fail'].append('พังกลางคัน # 18 ด่านผ้าไหม: '+str(e).split(chr(10))[0][:150])
    try:
        # 19 แท็บวิธีสั่งซื้อแบบ iOS: แผ่นเลื่อน + เนื้อหาเลื่อนข้าง
        m=Mock(); pg,errs=await page(b,m,init=CLEAN)
        await pg.evaluate("document.querySelector('#how').scrollIntoView()"); await pg.wait_for_timeout(300)
        await pg.click('#howSeg [data-how=web]'); await pg.wait_for_timeout(900)
        ok(await pg.evaluate("getComputedStyle(document.querySelector('#howSeg')).getPropertyValue('--i').trim()")=='1','กดแท็บที่ 2 แผ่นขาวเลื่อนไปทางขวา')
        ok(await pg.evaluate("document.querySelector('[data-howp=fb]').hidden && !document.querySelector('[data-howp=web]').hidden"),'เนื้อหาสลับเป็นสั่งในเว็บหลังจบแอนิเมชัน')
        await pg.click('#howSeg [data-how=fb]'); await pg.wait_for_timeout(900)
        ok(await pg.evaluate("!document.querySelector('[data-howp=fb]').hidden && document.querySelector('[data-howp=web]').hidden && document.querySelector('.howwrap').style.height===''"),'สลับกลับได้ ความสูงกลับเป็นปกติ')
        # 20 ขั้นตอนการทำผ้า อยู่บรรทัดเดียว + การ์ดสินค้าไม่สลับรูป
        for w in (1280,390):
            await pg.set_viewport_size({'width':w,'height':900}); await pg.wait_for_timeout(300)
            tops=await pg.evaluate("[...document.querySelectorAll('.chain span')].map(x=>x.offsetTop)")
            ok(len(set(tops))==1,f'ปลูกหม่อน→ทอมือ อยู่บรรทัดเดียว ({w}px)',tops)
            ov=await pg.evaluate("(()=>{const c=document.querySelector('.chain');const r=c.lastElementChild.getBoundingClientRect(),q=c.parentElement.getBoundingClientRect(),pr=parseFloat(getComputedStyle(c.parentElement).paddingRight);return r.right<=q.right-pr+1})()")
            ok(ov,f'แถบขั้นตอนไม่ล้นกรอบ ({w}px)')
        await pg.set_viewport_size({'width':1280,'height':900}); await pg.evaluate("document.querySelector('#shop').scrollIntoView()"); await pg.wait_for_timeout(1400)
        await pg.hover('.grid .item'); await pg.wait_for_timeout(700)
        tf=await pg.evaluate("getComputedStyle(document.querySelector('.grid .item')).transform")
        ok(tf.startswith('matrix(1.03'),'ชี้เมาส์ที่การ์ดสินค้า ทั้งกรอบขยายขึ้น',tf)
        ok(await pg.evaluate("document.querySelectorAll('.item .img .alt').length")==0,'การ์ดสินค้าไม่มีรูปที่สองสลับตอนชี้เมาส์')
        ok(not errs,'ไม่มี error ส่วนแท็บ/การ์ด',errs)
        await pg.close()
    except Exception as e:
        R['fail'].append('พังกลางคัน # 19-20: '+str(e).split(chr(10))[0][:150])
    try:
        # 21 แถบลอยด้านล่างเมื่อมีของในตะกร้า
        for w in (390,1280):
            m=Mock(); pg,errs=await page(b,m,w,init=CLEAN)
            ok(not await pg.evaluate("document.querySelector('#cbar').classList.contains('on')"),f'ตะกร้าว่าง: ไม่มีแถบด้านล่าง ({w}px)')
            await pg.evaluate("document.querySelector('.qadd').click()"); await pg.wait_for_timeout(700)
            ok(await pg.evaluate("document.querySelector('#cbar').classList.contains('on')"),f'ใส่ตะกร้าแล้ว: แถบด้านล่างขึ้น ({w}px)')
            t=await pg.evaluate("document.querySelector('#cbarT').textContent+'|'+document.querySelector('#cbarS').textContent")
            ok('1 ชิ้น' in t and 'ตะกร้า' in t and 'รอชำระเงิน' in t and '฿' in t,'แถบบอกจำนวนชิ้นและยอดรวม',t)
            r=await pg.evaluate("(()=>{const r=document.querySelector('#cbar').getBoundingClientRect();return [r.left>=0,r.right<=innerWidth,r.bottom<=innerHeight]})()")
            ok(all(r),f'แถบอยู่ในจอพอดี ({w}px)',r)
            th=await pg.evaluate("(()=>{const t=document.querySelector('.toast.on')||document.querySelector('.toast');return t.getBoundingClientRect().height})()")
            ok(th<60,f'ข้อความแจ้งเตือนอยู่บรรทัดเดียว ({w}px)',th)
            await pg.click('#cbar'); await pg.wait_for_timeout(600)
            ok(await pg.evaluate("document.querySelector('#cart').classList.contains('open')"),'กดแถบแล้วเปิดตะกร้า')
            vis=await pg.evaluate("getComputedStyle(document.querySelector('#cbar')).visibility")
            ok(vis=='hidden','เปิดตะกร้าอยู่: แถบหลบไป',vis)
            await pg.evaluate("document.querySelector('[data-rm]').click()"); await pg.wait_for_timeout(300)
            ok(not await pg.evaluate("document.querySelector('#cbar').classList.contains('on')"),'ลบของจนตะกร้าว่าง: แถบหายไป')
            ok(not errs,f'แถบตะกร้าไม่มี error ({w}px)',errs)
            await pg.close()
    except Exception as e:
        R['fail'].append('พังกลางคัน # 21 แถบตะกร้า: '+str(e).split(chr(10))[0][:150])
    try:
        # 22 เมนูบน: มีกรอบที่ส่วนที่กำลังดู + ค้นหา: x = ล้างคำ ไม่ปิด
        m=Mock(); pg,errs=await page(b,m,1000,800,init=CLEAN)
        ok(await pg.evaluate("getComputedStyle(document.querySelector('.nav nav')).display!=='none'"),'จอ 1000px เมนูบนยังอยู่')
        ok(await pg.evaluate("(()=>{const p=document.querySelector('.nav .pill').getBoundingClientRect();return p.right<=innerWidth})()"),'จอ 1000px ปุ่มติดต่อร้านไม่ล้นจอ')
        await pg.evaluate("document.documentElement.style.scrollBehavior='auto';document.getElementById('faq').scrollIntoView()"); await pg.wait_for_timeout(500)
        on=await pg.evaluate("(document.querySelector('.nav nav a.on')||{}).getAttribute?document.querySelector('.nav nav a.on').getAttribute('href'):null")
        ok(on=='#faq','เลื่อนไปคำถาม: เมนู "คำถาม" มีกรอบ',on)
        await pg.click('#searchBtn'); await pg.wait_for_timeout(500)
        ok(await pg.evaluate("document.querySelector('#srchX').hidden"),'ช่องค้นหาว่าง: ไม่มีปุ่ม x')
        await pg.fill('#srchIn','จี่'); await pg.wait_for_timeout(200)
        await pg.click('#srchX'); await pg.wait_for_timeout(300)
        ok(await pg.evaluate("document.querySelector('#srchIn').value===''&&!document.querySelector('#srch').hidden"),'กด x ล้างคำค้นหา แต่ยังอยู่หน้าค้นหา')
        ok(not errs,'ไม่มี error เมนู/ค้นหา',errs); await pg.close()
        # 23 ภาษาอังกฤษ
        for w in (1280,390):
            m=Mock(); pg,errs=await page(b,m,w,844,init=CLEAN+";try{localStorage.setItem('silkLang','en')}catch(e){}")
            ok(await pg.evaluate("document.documentElement.lang")=='en',f'EN: ตั้งภาษาเป็นอังกฤษ ({w}px)')
            t=await pg.evaluate("document.querySelector('#how h2,#how .h2,#how')?.innerText||''")
            ok('How to order' in t,'EN: หัวข้อวิธีสั่งซื้อเป็นภาษาอังกฤษ',t[:60])
            nm=await pg.evaluate("[...document.querySelectorAll('.item h3, .item .nm, .item b')].map(x=>x.textContent).join('|')")
            ok('Chi Phet' in nm or 'Kong Sai' in nm,'EN: ชื่อลายผ้าเขียนทับศัพท์',nm[:120])
            vis=await pg.evaluate("[...document.querySelectorAll('.lang')].some(l=>l.getClientRects().length&&getComputedStyle(l).display!=='none')")
            ok(vis,f'มีปุ่มเปลี่ยนภาษาให้เห็น ({w}px)')
            ok(await pg.evaluate("(()=>{const p=document.querySelector('.nav .pill').getBoundingClientRect();return p.right<=innerWidth+1})()"),f'EN: แถบบนไม่ล้นจอ ({w}px)')
            ok(not errs,f'EN ไม่มี error ({w}px)',errs); await pg.close()
        m=Mock(); pg,errs=await page(b,m,1280,800,init="try{if(!sessionStorage.t){localStorage.clear();sessionStorage.t=1}}catch(e){}")
        await pg.click('.nav .lang [data-lang=en]'); await pg.wait_for_timeout(1800)
        ok(await pg.evaluate("document.documentElement.lang")=='en','กด EN แล้วเปลี่ยนเป็นภาษาอังกฤษ')
        await pg.click('.nav .lang [data-lang=th]'); await pg.wait_for_timeout(1800)
        ok(await pg.evaluate("document.documentElement.lang")=='th','กด TH แล้วกลับเป็นภาษาไทย')
        await pg.close()
    except Exception as e:
        R['fail'].append('พังกลางคัน # 22-23: '+str(e).split(chr(10))[0][:150])
    # หมวดย่อยผ้าไหม + ซ่อนหมวดที่ไม่มีของ + ไม่มีตัวกรองพร้อมส่ง
    try:
        global ITEMS
        keep=ITEMS
        ITEMS=[dict(keep[0],id='S-1',code='S-1',category='ผ้าไหม',tech='มัดหมี่ 3 ตะกอ',subtype='สายฝน'),dict(keep[0],id='S-2',code='S-2',category='ผ้าไหม',tech='มัดหมี่ 3 ตะกอ',subtype=''),dict(keep[0],id='S-3',code='S-3',category='ผ้าไหม',tech='มัดหมี่ 2 ตะกอ',pattern='ลายน้ำไหล',subtype='')]
        m=Mock(); pg,errs=await page(b,m,1280,900,url=BASE+'#all'); await pg.wait_for_timeout(1500)
        cats=await pg.evaluate("[...document.querySelectorAll('#catChips button')].map(b=>b.dataset.c)")
        ok('กระเป๋า' not in cats and 'ผ้าไหม' in cats,'ซ่อนหมวดที่ยังไม่มีของ',cats)
        ok(await pg.evaluate("!document.querySelector('#chips .chip')"),'ไม่มีตัวกรองพร้อมส่ง')
        ok(await pg.evaluate("document.querySelector('#subChips').hidden"),'หมวดย่อยซ่อนตอนเลือกทั้งหมด')
        await pg.click('#catChips [data-c="ผ้าไหม"]'); await pg.wait_for_timeout(400)
        subs=await pg.evaluate("[...document.querySelectorAll('#subChips button')].map(b=>b.dataset.sub+':'+b.querySelector('.n').textContent)")
        ok(subs==['all:3','สายฝน:1','น้ำไหล:1','2 ตะกอ:1','3 ตะกอ:2'],'หมวดย่อยผ้าไหม เฉพาะที่มีของ',subs)
        await pg.click('#subChips [data-sub="3 ตะกอ"]'); await pg.wait_for_timeout(400)
        n=await pg.evaluate("document.querySelectorAll('#grid .item').length"); ok(n==2,'กรอง 3 ตะกอ ได้ 2 ผืน',n)
        await pg.click('#subChips [data-sub="สายฝน"]'); await pg.wait_for_timeout(400)
        ids=await pg.evaluate("[...document.querySelectorAll('#grid .item')].map(a=>a.getAttribute('href'))"); ok(ids==['#p/S-1'],'กรองสายฝน',ids)
        await pg.click('#catChips [data-c="all"]'); await pg.wait_for_timeout(300)
        ITEMS_P=await pg.evaluate("[...document.querySelectorAll('#grid .item')].length")
        await pg.fill('#pMax','2999'); await pg.wait_for_timeout(500)
        prs=await pg.evaluate("window.__SILK_ALL.filter(p=>p.price<=2999).length"); n=await pg.evaluate("document.querySelectorAll('#grid .item').length")
        ok(n==prs and n<ITEMS_P,'กรองราคาสูงสุด',[n,prs,ITEMS_P])
        await pg.fill('#pMax',''); await pg.fill('#pMin','99999'); await pg.wait_for_timeout(500)
        ok('ช่วงราคา' in await pg.inner_text('#grid'),'ไม่มีของในช่วงราคา บอกให้ขยาย')
        ok(await pg.evaluate("!document.querySelector('#pClr').hidden"),'มีปุ่มล้างช่วงราคา')
        await pg.click('#pClr'); await pg.wait_for_timeout(500); ok(await pg.evaluate("document.querySelectorAll('#grid .item').length")==ITEMS_P,'ล้างช่วงราคาแล้วกลับมาครบ')
        ok(not errs,'หมวดย่อย: ไม่มี error',errs); await pg.close(); ITEMS=keep
    except Exception as e:
        R['fail'].append('หมวดย่อย: '+str(e).split(chr(10))[0][:150])
    # เปิดครั้งถัดไป: โชว์สินค้าที่จำไว้ทันที ไม่ต้องรอเซิร์ฟเวอร์
    try:
        m=Mock(); pg,errs=await page(b,m); await pg.wait_for_timeout(1500)
        n0=await pg.evaluate("(window.__SILK_ALL||[]).filter(p=>p._stock).length")
        async def slow(route):
            await asyncio.sleep(4); await route.fulfill(status=200,content_type='application/json',body=json.dumps({"items":[],"i18n":{},"shop":{},"checkout":{"on":False}}))
        await pg.unroute('**/functions/v1/silk-log'); await pg.unroute('**/functions/v1/silk-api')
        await pg.route('**/functions/v1/silk-log',slow); await pg.route('**/functions/v1/silk-api',slow)
        await pg.reload(); await pg.wait_for_timeout(700)
        n1=await pg.evaluate("(window.__SILK_ALL||[]).filter(p=>p._stock).length")
        ok(n0>0 and n1==n0,'เปิดซ้ำ: โชว์สินค้าจากที่จำไว้ทันที (ไม่รอเซิร์ฟเวอร์ 4 วิ)',[n0,n1])
        await pg.wait_for_timeout(4500); n2=await pg.evaluate("(window.__SILK_ALL||[]).filter(p=>p._stock).length")
        ok(n2==0,'ข้อมูลใหม่มาถึงแล้วอัปเดตตาม (ของขายหมดหายไป)',n2)
        ok(not errs,'แคชหน้าร้าน: ไม่มี error',errs); await pg.close()
    except Exception as e:
        R['fail'].append('แคชหน้าร้าน: '+str(e).split(chr(10))[0][:150])
    try: await pg.close()
    except Exception: pass
    await b.close()
asyncio.run(main())
srv.terminate()
print(f"\nหน้าร้าน: ผ่าน {R['pass']} / ไม่ผ่าน {len(R['fail'])}")
for f in R['fail']: print('  ✗',f)
