from pathlib import Path
import zipfile,hashlib,re,sys,io
p=Path(sys.argv[1])
ios=p.suffix==".ipa"
assert ios or p.suffix==".apk"
digest=hashlib.sha256(p.read_bytes()).hexdigest()
flags=[]
entries=0
def scan(z,level):
 global entries
 if level>=6: raise ValueError('Archive depth')
 for i in z.infolist():
  entries+=1
  n=i.filename
  if re.search(r'(?i)(?:^|/)(?:\.env(?:\..+)?|\.git|node_modules|sync-agent|intranet|gateway/src|id_rsa|credentials\.json)(?:/|$)|\.(?:sqlite3?|db|log|p12|jks|keystore|pem|sql|bak|map|csv|tsx?)$',n):flags.append(('name',n))
  b=z.read(i)
  if b.startswith(bytes.fromhex('1f8b08')):
   import gzip
   b=gzip.decompress(b)
   if n.endswith('publicsuffixes.gz'):
    if not (b'com\n' in b and b'org\n' in b): raise ValueError('Invalid suffix list')
   else:flags.append(('gzip',n))
  if re.search(rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|rzp_(?:live|test)_[a-zA-Z0-9]{12,}|github_pat_[A-Za-z0-9_]{40,}|ghp_[A-Za-z0-9]{30,}|AKIA[A-Z0-9]{16}|mongodb(?:\+srv)?://[^/\s]{1,100}:[^/\s]{1,100}@|SQLite format 3\x00.{8}\x00\x00',b):flags.append(('content',n))
  if b.startswith(b'PK\x03\x04') or n.lower().endswith(('.jar','.zip','.apk','.ipa','.aar')):scan(zipfile.ZipFile(io.BytesIO(b)),level+1)
  if b.startswith((b'7z\xbc\xaf',b'Rar!',b'\x1f\x8b\x08')):flags.append(('archive',n))
scan(zipfile.ZipFile(p),0)
def font(flag):
 kind,name=flag
 if kind!='name' or not ios:return False
 prefix='Payload/PosnicPOS.app/assets/node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons/Fonts/'
 if name.endswith('/') and prefix.startswith(name):return True
 if not name.startswith(prefix) or not name.endswith('.ttf'):return False
 local=Path('node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons/Fonts')/Path(name).name
 return local.is_file() and local.read_bytes()==zipfile.ZipFile(p).read(name)
flags=[f for f in flags if not font(f)]
print(digest,entries,'flag count',len(flags))
if flags: raise SystemExit('Archive needs manual review')
