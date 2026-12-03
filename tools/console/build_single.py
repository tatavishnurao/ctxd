import os, re
D=os.path.dirname(os.path.abspath(__file__))
h=open(__import__('os').path.join(D,'index.html')).read()
h=re.sub(r'<meta http-equiv="Content-Security-Policy"[^>]*>\n','',h)
css=open(os.path.join(D,'console.css')).read()
h=h.replace('<link rel="stylesheet" href="console.css">','<style>\n'+css+'\n</style>')
def inline(m):
    src=m.group(1)
    js=open(os.path.join(D,src)).read().replace('</script','<\\/script')
    return '<script>\n'+js+'\n</script>'
h=re.sub(r'<script src="([^"]+)"></script>',inline,h)
open(os.path.join(D,'console.single.html'),'w',encoding='utf-8').write(h)
print(len(h))
