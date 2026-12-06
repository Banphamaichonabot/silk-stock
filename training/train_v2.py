"""เทรนโมเดลทายลายผ้าไหมเวอร์ชันปรับปรุง
- RGB + preprocess_input ของ MobileNetV2 (-1..1)
- ครอปสี่เหลี่ยมจัตุรัส + augmentation
- หัวโมเดล GAP -> Dropout -> Dense
- เทรนหัวก่อน แล้วปลดล็อกชั้นบนของฐานมาเทรนต่อ
- class_weight, EarlyStopping
- แบ่งชุดทดสอบตามกลุ่มรูปที่หน้าตาเกือบเหมือนกัน (กันผ้าผืนเดียวกันอยู่ทั้งสองชุด)
"""
import os, sys, json, glob, random, time
os.environ['TF_CPP_MIN_LOG_LEVEL'] = '3'
import numpy as np, tensorflow as tf
from PIL import Image

SIZE = int(os.environ.get('SIZE', 224))
ROOT = '/home/claude/ds/raw'
OUT = os.environ.get('OUT', '/home/claude/ds/out')
os.makedirs(OUT, exist_ok=True)
rng = np.random.RandomState(42); random.seed(42); tf.random.set_seed(42)

labels = [l.split('\t')[1] for l in open(f'{ROOT}/labels.tsv', encoding='utf-8').read().strip().split('\n')]
labels = [('ลายจี่เพรช' if l == 'ลายจี้เพรช' else l) for l in labels]
dirs = sorted(glob.glob(f'{ROOT}/L*'))
paths, ys = [], []
for i, d in enumerate(dirs):
    for f in sorted(os.listdir(d)):
        paths.append(os.path.join(d, f)); ys.append(i)
ys = np.array(ys); N = len(paths); C = len(labels)
print('images', N, 'classes', C, flush=True)

def load(p, size, mode):
    im = Image.open(p).convert('RGB'); w, h = im.size
    if mode == 'center':
        s = min(w, h); l = (w - s) // 2; t = (h - s) // 2
        im = im.crop((l, t, l + s, t + s))
    return np.asarray(im.resize((size, size), Image.BILINEAR), dtype=np.uint8)

# ---------- ฐาน MobileNetV2 เอาน้ำหนัก ImageNet จาก model2.h5 ----------
old = tf.keras.models.load_model('/mnt/user-data/uploads/1b917be0-model2.h5', compile=False)
old_base = old.layers[0]
def make_base(size):
    b = tf.keras.applications.MobileNetV2(input_shape=(size, size, 3), include_top=False, weights=None)
    b.set_weights(old_base.get_weights()); return b
pre = tf.keras.applications.mobilenet_v2.preprocess_input

# ---------- แบ่งชุดตามกลุ่มรูปที่เหมือนกันมาก ----------
feat_base = make_base(160)
X160 = np.stack([load(p, 160, 'center') for p in paths])
F = feat_base.predict(pre(X160.astype('float32')), batch_size=64, verbose=0).mean((1, 2))
F /= np.linalg.norm(F, axis=1, keepdims=True)
parent = list(range(N))
def find(a):
    while parent[a] != a: parent[a] = parent[parent[a]]; a = parent[a]
    return a
for c in range(C):
    idx = np.where(ys == c)[0]; S = F[idx] @ F[idx].T
    a, b = np.where(np.triu(S, 1) > 0.93)
    for i, j in zip(a, b): parent[find(idx[i])] = find(idx[j])
groups = np.array([find(i) for i in range(N)])
print('groups', len(set(groups)), flush=True)
val_mask = np.zeros(N, bool)
for c in range(C):
    g = sorted(set(groups[ys == c])); rng.shuffle(g)
    tot = (ys == c).sum(); got = 0
    for gg in g:
        if got >= 0.2 * tot: break
        m = (groups == gg) & (ys == c); val_mask |= m; got += m.sum()
tr, va = np.where(~val_mask)[0], np.where(val_mask)[0]
print('train', len(tr), 'val', len(va), flush=True)
del X160

# ---------- ข้อมูล ----------
Xall = np.stack([load(p, int(SIZE * 1.15), 'none') for p in paths])   # เก็บเผื่อครอปสุ่ม
Xval = np.stack([load(paths[i], SIZE, 'center') for i in va])
aug = tf.keras.Sequential([
    tf.keras.layers.RandomFlip('horizontal_and_vertical'),
    tf.keras.layers.RandomRotation(0.08, fill_mode='reflect'),
    tf.keras.layers.RandomZoom((-0.15, 0.15), fill_mode='reflect'),
    tf.keras.layers.RandomContrast(0.2),
    tf.keras.layers.RandomBrightness(0.15, value_range=(0, 255)),
])
def train_ds(bs=32):
    def gen():
        idx = tr.copy(); rng.shuffle(idx)
        for i in idx: yield Xall[i], ys[i]
    ds = tf.data.Dataset.from_generator(gen, output_signature=(tf.TensorSpec((None, None, 3), tf.uint8), tf.TensorSpec((), tf.int64)))
    def crop(x, y):
        h = tf.shape(x)[0]; w = tf.shape(x)[1]; s = tf.minimum(h, w)
        frac = tf.random.uniform((), 0.65, 1.0); cs = tf.cast(tf.cast(s, tf.float32) * frac, tf.int32)
        x = tf.image.random_crop(x, (cs, cs, 3)); x = tf.image.resize(x, (SIZE, SIZE))
        return x, tf.one_hot(y, C)
    return ds.map(crop, num_parallel_calls=2).batch(bs).map(lambda x, y: (pre(aug(x, training=True)), y), num_parallel_calls=2).prefetch(2)
val_ds = tf.data.Dataset.from_tensor_slices((pre(Xval.astype('float32')), tf.one_hot(ys[va], C))).batch(64)

cw = {c: len(tr) / (C * max(1, (ys[tr] == c).sum())) for c in range(C)}

# ---------- โมเดล ----------
base = make_base(SIZE); base.trainable = False
inp = tf.keras.Input((SIZE, SIZE, 3))
x = base(inp, training=False)
x = tf.keras.layers.GlobalAveragePooling2D()(x)
x = tf.keras.layers.Dropout(0.3)(x)
outp = tf.keras.layers.Dense(C, activation='softmax')(x)
model = tf.keras.Model(inp, outp)
ck = os.path.join(OUT, 'best.keras')
cbs = lambda: [tf.keras.callbacks.EarlyStopping(monitor='val_accuracy', patience=4, restore_best_weights=True),
               tf.keras.callbacks.ModelCheckpoint(ck, monitor='val_accuracy', save_best_only=True)]
t0 = time.time()
model.compile(tf.keras.optimizers.Adam(1e-3), 'categorical_crossentropy', metrics=['accuracy'])
model.fit(train_ds(), validation_data=val_ds, epochs=int(os.environ.get('E1', 10)), class_weight=cw, callbacks=cbs(), verbose=2)
print('phase1 done', round(time.time() - t0), 's', flush=True)

base.trainable = True
for l in base.layers[:-int(os.environ.get('UNFREEZE', 40))]: l.trainable = False
for l in base.layers:
    if isinstance(l, tf.keras.layers.BatchNormalization): l.trainable = False
model.compile(tf.keras.optimizers.Adam(1e-5), 'categorical_crossentropy', metrics=['accuracy'])
model.fit(train_ds(), validation_data=val_ds, epochs=int(os.environ.get('E2', 15)), class_weight=cw, callbacks=cbs(), verbose=2)
print('phase2 done', round(time.time() - t0), 's', flush=True)

# ---------- วัดผล ----------
pv = model.predict(val_ds, verbose=0).argmax(1); yv = ys[va]
acc = float((pv == yv).mean())
per = {labels[c]: round(float((pv[yv == c] == c).mean()), 3) for c in range(C)}
# โมเดลเดิม: BGR, ย่อทั้งภาพ 128, /255  (หมายเหตุ: โมเดลเดิมเคยเห็นรูปพวกนี้ตอนเทรน ตัวเลขจึงสูงเกินจริง)
Xo = np.stack([load(paths[i], 128, 'none')[..., ::-1] for i in va]).astype('float32') / 255
po = old.predict(Xo, batch_size=64, verbose=0).argmax(1)
acc_old = float((po == yv).mean())
res = {'size': SIZE, 'val_n': int(len(va)), 'train_n': int(len(tr)), 'acc_new': round(acc, 4), 'acc_old_seen': round(acc_old, 4), 'per_class': per, 'labels': labels}
print(json.dumps(res, ensure_ascii=False, indent=1), flush=True)
json.dump(res, open(os.path.join(OUT, 'result.json'), 'w'), ensure_ascii=False, indent=1)
model.save(os.path.join(OUT, 'final.keras'))
model.save(os.path.join(OUT, 'final.h5'))
