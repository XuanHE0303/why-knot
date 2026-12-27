import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {existsSync,mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {tmpdir} from 'node:os'
import {extractFile,MAX_FILE_BYTES,MAX_FILE_CHARS} from './files.mjs'

const temp=mkdtempSync(join(tmpdir(),'weave-files-'))
const testText='你好，机器人\nX & Y < Z'
const asDocx=input=>execFileSync('/usr/bin/textutil',['-format','txt','-inputencoding','utf-8','-convert','docx','-stdin','-stdout'],{input})
const makeOffice=entries=>{
  const cwd=mkdtempSync(join(temp,'office-'))
  for(const [name,content] of Object.entries(entries)){
    const path=join(cwd,name)
    mkdirSync(dirname(path),{recursive:true})
    writeFileSync(path,content)
  }
  return execFileSync('/usr/bin/zip',['-q','-X','-',...Object.keys(entries)],{cwd})
}
const pdfBuilder=[
  'import Foundation',
  'import CoreGraphics',
  'import CoreText',
  'for type in ["normal","blank","locked"] {',
  '  var page = CGRect(x:0,y:0,width:500,height:500)',
  '  let url = URL(fileURLWithPath:type+".pdf")',
  '  let props: [CFString:Any] = type == "locked" ? [kCGPDFContextUserPassword:"fixture",kCGPDFContextOwnerPassword:"owner"] : [:]',
  '  let c = CGContext(url as CFURL, mediaBox:&page, props as CFDictionary)!',
  '  for title in ["你好，机器人", "Follow-up 2"] {',
  '    c.beginPDFPage(nil)',
  '    c.fill(CGRect(x:10,y:10,width:100,height:80))',
  '    if type != "blank" {',
  '      let font = CTFontCreateWithName((title.contains("你好") ? "PingFangSC-Regular" : "Menlo-Regular") as CFString,22,nil)',
  '      let line = CTLineCreateWithAttributedString(NSAttributedString(string:title,attributes:[NSAttributedString.Key(kCTFontAttributeName as String):font]))',
  '      c.textPosition = CGPoint(x:30,y:360)',
  '      CTLineDraw(line,c)',
  '    }',
  '    c.endPDFPage()',
  '  }',
  '  c.closePDF()',
  '}'
].join('\n')

try{
  const read=(name,content)=>extractFile(name,Buffer.from(content))
  for(const ext of ['txt','md','csv','json','ts','py','js','tex']){
    const file=await read('folder/测试.'+ext,testText.replace('\n','\r\n'))
    assert.equal(file.name,'测试.'+ext)
    assert.equal(file.text,testText)
    assert.equal(file.truncated,false)
  }
  assert.equal((await read('UTF-16.csv',Buffer.from('\ufeff'+testText,'utf16le'))).text,testText)
  assert.equal((await read('GBK.txt',[0xc4,0xe3,0xba,0xc3])).text,'你好')
  const cut=await read('large.txt','字'.repeat(MAX_FILE_CHARS-1)+'🌳下一页')
  assert.equal(cut.text.length,MAX_FILE_CHARS-1)
  assert.equal(cut.truncated,true)
  await assert.rejects(read('empty.txt',' '),/没有可提取/)
  await assert.rejects(read('data.exe','example'),e=>e.status===415)
  await assert.rejects(read('image.txt',[1,2,3,0]),/格式不匹配/)
  await assert.rejects(extractFile('large.txt',Buffer.alloc(MAX_FILE_BYTES+1)),e=>e.status===413)
  console.log('PASS · Markdown, text, code, CSV, UTF-16, GBK, Unicode-safe limits, unsupported files')

  if(process.platform==='darwin'&&existsSync(new URL('document-text',import.meta.url))){
    const doc=await extractFile('测试文档.DOCX',asDocx(testText))
    assert.equal(doc.text,testText)
    const huge=await extractFile('long.docx',asDocx('a'.repeat(MAX_FILE_CHARS+80)))
    assert.equal(huge.text.length,MAX_FILE_CHARS)
    assert.equal(huge.truncated,true)
    const slide=n=>'<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>机器人 '+n+'</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>'
    const deck=makeOffice({'ppt/slides/slide10.xml':slide(10),'ppt/slides/slide2.xml':slide(2),'ppt/slides/slide1.xml':slide(1),'ppt/notesSlides/notesSlide1.xml':slide(100)})
    const slides=(await extractFile('deck.pptx',deck)).text
    assert.match(slides,/机器人 1\n+【幻灯片 2】\n机器人 2\n+【幻灯片 10】\n机器人 10$/)
    const ns='xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    const workbook=makeOffice({
      'xl/worksheets/sheet1.xml':'<worksheet '+ns+'><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>分数</t></is></c></row><row><c r="A2"><v>123</v></c><c r="C2"><f>100+20</f><v>120</v></c></row></sheetData></worksheet>',
      'xl/sharedStrings.xml':'<sst '+ns+'><si><r><t>用户</t></r><r><t>名</t></r></si></sst>'
    })
    assert.equal((await extractFile('book.xlsx',workbook)).text,'【工作表 1】\nA1=用户名\tC1=分数\nA2=123\tC2=120')
    await assert.rejects(read('no.docx','not zip'),/格式不匹配/)
    await assert.rejects(extractFile('bad.docx',makeOffice({'word/document.xml':'<!DOCTYPE bad><test>bad</test>'})),/格式不匹配/)
    await assert.rejects(extractFile('oversize.docx',makeOffice({'word/document.xml':Buffer.alloc(24*1024*1024+1,65)})),e=>e.status===413)
    console.log('PASS · macOS-generated DOCX, ordered PPTX, XLSX values, malformed and oversized archives')

    execFileSync('/usr/bin/swift',['-module-cache-path',join(tmpdir(),'WhyKnotSwiftCache'),'-'],{cwd:temp,input:pdfBuilder})
    const pdf=name=>extractFile(name+'.pdf',readFileSync(join(temp,name+'.pdf')))
    const article=await pdf('normal')
    assert.equal(article.pages,2)
    assert.match(article.text,/【第 1 页】[\s\S]*【第 2 页】/)
    assert.match(article.text,/你好，机器人/)
    assert.match(article.text,/Follow-up 2/)
    await assert.rejects(pdf('blank'),/OCR/)
    await assert.rejects(pdf('locked'),/密码保护/)
    await assert.rejects(read('invalid.pdf','sample'),/格式不匹配/)
    console.log('PASS · real two-page Chinese PDF, no-text PDF, encrypted PDF and invalid PDF')
  }else console.log('SKIP · native PDF and Office support requires a locally built macOS helper')
}finally{
  rmSync(temp,{force:true,recursive:true})
}
