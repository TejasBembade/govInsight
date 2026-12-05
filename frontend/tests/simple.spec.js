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
 await expect(page.locator('input[type="file"]')).toHaveCount(2);
 await expect(page.getByLabel('Supporting PDFs (optional)')).toHaveAttribute('multiple','');
 await page.getByRole('link',{name:'Suggestions',exact:true}).click();
 for(const example of [
  {id:'sample:mgnrega',name:'MGNREGA',filename:'synthetic_mgnrega.csv',state:'Uttar Pradesh',rate:/55(?:\.0+)?%/},
  {id:'sample:pmay',name:'PMAY',filename:'synthetic_pmay.csv',state:'Uttar Pradesh',rate:/57(?:\.0+)?%/},
  {id:'sample:jjm',name:'Jal Jeevan Mission',filename:'synthetic_jjm.csv',state:'Rajasthan',rate:/58(?:\.0+)?%/},
 ]){
  const response=await page.request.post('/api/workspace/suggestions',{data:{dataset_id:example.id}});
  expect(response.status()).toBe(200);
  const result=await response.json();
  expect(result.suggestions).toHaveLength(10);
  expect(new Set(result.suggestions.map(item=>item.title)).size).toBe(10);
  for(const item of result.suggestions){
   expect(item.evidence).toBeTruthy();
   expect(item.action).toBeTruthy();
  }
  await page.getByLabel('Dataset',{exact:true}).selectOption(example.id);
  await expect(page.locator('.scope-line')).toContainText(example.name);
  await expect(page.locator('.suggestion-card')).toHaveCount(10);
  await expect(page.getByText('10 recommendations',{exact:false}).first()).toBeVisible();
  await expect(page.getByText(example.filename,{exact:false}).first()).toBeVisible();
  await expect(page.locator('.suggestion-card').filter({hasText:example.state}).filter({hasText:example.rate}).first()).toBeVisible();
  await expect(page.locator('.suggestion-card').filter({hasText:/awareness/i}).first()).toBeVisible();
  await expect(page.locator('.suggestion-card').first().getByText('Next step',{exact:true})).toBeVisible();
 }
 await page.getByRole('link',{name:'Overview',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Overview',exact:true})).toBeVisible();
 await page.getByLabel('Dataset',{exact:true}).selectOption('sample:jjm');
 await expect(page.locator('.scope-line')).toContainText('Jal Jeevan Mission');
 await page.screenshot({path:'test-results/simple-overview.png',fullPage:true});
 await page.setViewportSize({width:390,height:844});
 for(const name of ['Datasets','AI Assistant','Suggestions','Overview']){
  await page.getByRole('link',{name,exact:true}).click();
  await expect(page.getByRole('heading',{name,exact:true})).toBeVisible();
  if(name==='Suggestions'){
   await expect(page.locator('.suggestion-card')).toHaveCount(10);
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
   await page.screenshot({path:'test-results/simple-suggestions-mobile.png',fullPage:true});
  }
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
 await expect(page.locator('.scope-line')).toContainText(filename);
 await expect(page.locator('.suggestion-card').filter({hasText:'Complete missing entries'})).toBeVisible();
 expect(await page.locator('.suggestion-card').count()).toBeLessThanOrEqual(10);
 expect(errors).toEqual([]);
});

test('financial upload recommendations stay private, grounded and linked to their CSV',async({page})=>{
 const errors=errorsFor(page);const filename=`csv-only-smoke-financial-${Date.now()}.csv`;
 await page.goto('/datasets');
 await page.getByLabel('CSV file').setInputFiles({name:filename,mimeType:'text/csv',buffer:Buffer.from('State,FY,Budget Allocated (INR),Expenditure (INR),Funds Released (INR)\nOdisha,2024-25,1000,200,900\nKerala,2024-25,500,450,480\n')});
 const pendingUpload=page.waitForResponse(response=>response.url().endsWith('/api/workspace/uploads')&&response.request().method()==='POST');
 await page.getByRole('button',{name:'Upload CSV',exact:true}).click();
 const upload=await(await pendingUpload).json();
 await expect(page.getByRole('heading',{name:`${filename} review`,exact:true})).toBeVisible();
 const denied=await page.request.post('/api/workspace/suggestions',{data:{dataset_id:upload.id}});
 expect(denied.status()).toBe(403);
 const pendingSuggestions=page.waitForResponse(response=>response.url().endsWith('/api/workspace/suggestions')&&response.request().method()==='POST');
 await page.getByRole('link',{name:'View suggestions',exact:true}).click();
 const suggestionResponse=await pendingSuggestions;
 expect(suggestionResponse.status()).toBe(200);
 expect(suggestionResponse.request().postDataJSON()).toEqual({dataset_id:upload.id,tracking_token:upload.tracking_token});
 await expect(page.locator('.scope-line')).toContainText(filename);
 const cards=page.locator('.suggestion-card');
 await expect(cards.filter({hasText:'Odisha'}).first()).toBeVisible();
 await expect(cards.filter({hasText:'Odisha'}).filter({hasText:/20(?:\.0+)?%/}).first()).toBeVisible();
 expect(await cards.count()).toBeLessThanOrEqual(10);
 await expect(page.locator('.suggestion-list')).not.toContainText('Uttar Pradesh');
 await expect(cards.filter({hasText:/awareness/i}).first()).toBeVisible();
 await page.getByRole('link',{name:'Review this CSV',exact:true}).click();
 await expect(page.getByRole('heading',{name:`${filename} review`,exact:true})).toBeVisible();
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
