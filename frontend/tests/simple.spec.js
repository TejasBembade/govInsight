import {test,expect} from '@playwright/test';

const errorsFor=page=>{const errors=[];page.on('pageerror',e=>errors.push(e.message));return errors;};
test('four compact tabs, three one-click reviews, overview and suggestions',async({page})=>{
 const errors=errorsFor(page);
 await page.goto('/');
 await expect(page.getByRole('heading',{name:'Overview',exact:true})).toBeVisible();
 await expect(page.locator('nav a')).toHaveCount(4);
 await expect(page.getByText('36',{exact:true}).first()).toBeVisible();
 await page.getByRole('link',{name:'Datasets',exact:true}).click();
 await expect(page.locator('.dataset-card')).toHaveCount(3);
 for(const name of ['MGNREGA','PMAY','Jal Jeevan Mission']){
  await page.getByRole('button',{name:`Review ${name}`,exact:true}).click();
  await expect(page.getByRole('heading',{name:`${name} review`,exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'CSV preview',exact:true})).toBeVisible();
 }
 expect(await page.getByLabel('CSV file').getAttribute('accept')).toContain('.csv');
 await expect(page.locator('input[type="file"]')).toHaveCount(1);
 await page.getByRole('link',{name:'Suggestions',exact:true}).click();
 await expect(page.locator('.suggestion-card').first()).toBeVisible();
 await page.getByLabel('Dataset',{exact:true}).selectOption('sample:pmay');
 await expect(page.locator('.scope-line')).toContainText('PMAY');
 await page.getByRole('link',{name:'Overview',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Overview',exact:true})).toBeVisible();
 await page.getByLabel('Dataset',{exact:true}).selectOption('sample:jjm');
 await expect(page.locator('.scope-line')).toContainText('Jal Jeevan Mission');
 await page.screenshot({path:'test-results/simple-overview.png',fullPage:true});
 await page.setViewportSize({width:390,height:844});
 for(const name of ['Datasets','AI Assistant','Suggestions','Overview']){
  await page.getByRole('link',{name,exact:true}).click();
  await expect(page.getByRole('heading',{name,exact:true})).toBeVisible();
 }
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
 await page.screenshot({path:'test-results/simple-mobile.png',fullPage:true});
 expect(errors).toEqual([]);
});

test('CSV upload, immediate private review, dataset-scoped chat and switching',async({page})=>{
 const errors=errorsFor(page);const filename=`csv-only-smoke-${Date.now()}.csv`;
 await page.goto('/assistant');
 await expect(page.getByRole('heading',{name:'Which dataset would you like to ask about?'})).toBeVisible();
 await expect(page.getByLabel('Ask about this dataset')).toHaveCount(0);
 await page.getByRole('link',{name:'Datasets',exact:true}).click();
 await page.getByLabel('CSV file').setInputFiles({name:filename,mimeType:'text/csv',buffer:Buffer.from('Product,Units,Score\nA,10,8\nB,20,\nA,5,6\n')});
 const response=page.waitForResponse(r=>r.url().endsWith('/api/workspace/uploads')&&r.request().method()==='POST');
 await page.getByRole('button',{name:'Upload CSV',exact:true}).click();
 const upload=await(await response).json();expect(upload.tracking_token).toBeTruthy();
 await expect(page.getByRole('heading',{name:`${filename} review`,exact:true})).toBeVisible();
 await expect(page.locator('.quality-strip')).toContainText('1 missing cells');
 const unauthorized=await page.request.post('/api/workspace/review',{data:{dataset_id:upload.id}});
 expect(unauthorized.status()).toBe(403);
 let calls=0;
 await page.route('**/api/workspace/assistant',async route=>{
  const body=route.request().postDataJSON();calls++;
  if(calls===1){expect(body.dataset_id).toBe(upload.id);expect(body.tracking_token).toBe(upload.tracking_token);}
  else{expect(body.dataset_id).toBe('sample:pmay');expect(body.history).toEqual([]);}
  await route.fulfill({json:{answer:calls===1?'The total Units is 35, from this CSV only.':'PMAY is the selected housing example with 12 rows.',kind:'dataset',llm_used:false,sources:[{name:calls===1?filename:'synthetic_pmay.csv',dataset_id:body.dataset_id}],result:{columns:['value'],rows:[{value:calls===1?35:12}],calculation:'Deterministic test evidence'},followups:[]}});
 });
 await page.getByRole('link',{name:'Ask about this CSV',exact:true}).click();
 await page.getByLabel('Ask about this dataset').fill('What is the total Units?');
 await page.getByRole('button',{name:'Send question'}).click();
 await expect(page.locator('.chat-message.assistant')).toContainText('35');
 await expect(page.locator('.answer-source')).toContainText(filename);
 await page.getByRole('button',{name:'Switch dataset',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Which dataset would you like to ask about?'})).toBeVisible();
 await page.getByLabel('Choose dataset',{exact:true}).selectOption('sample:pmay');
 await page.getByRole('button',{name:'Start chat',exact:true}).click();
 await expect(page.locator('.chat-message')).toHaveCount(0);
 await page.getByLabel('Ask about this dataset').fill('Summarize this dataset');
 await page.getByRole('button',{name:'Send question'}).click();
 await expect(page.locator('.chat-message.assistant')).toContainText('PMAY');
 await expect(page.locator('.chat-message.assistant')).not.toContainText(filename);
 await page.getByRole('link',{name:'Suggestions',exact:true}).click();
 await page.getByLabel('Dataset',{exact:true}).selectOption(upload.id);
 await expect(page.locator('.suggestion-card')).toContainText('Complete missing entries');
 expect(errors).toEqual([]);
});

test('non-CSV input is rejected without adding another workflow',async({page})=>{
 await page.goto('/datasets');
 await page.getByLabel('CSV file').setInputFiles({name:'not-a-dataset.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-invalid')});
 await page.getByRole('button',{name:'Upload CSV',exact:true}).click();
 await expect(page.getByRole('alert')).toContainText('Choose a CSV file');
 const response=await page.request.post('/api/workspace/uploads',{multipart:{file:{name:'not-a-dataset.xlsx',mimeType:'application/octet-stream',buffer:Buffer.from('fake')}}});
 expect(response.status()).toBe(422);
});
