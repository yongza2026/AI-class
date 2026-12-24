import { describe, it, expect } from 'vitest';
import { emptyDataset } from './data/migration';
import { operationsOverview } from './operationsOverview';
describe('operations overview',()=>{
 it('distinguishes no input, a closed zero-sales day, and a holiday',()=>{
  const data=emptyDataset('2026-12-24');
  expect(operationsOverview(data,'2026-12-24').dayStatus).toBe('판매 미입력');
  data.calendar=[{date:'2026-12-24',isOpen:true,recordComplete:true}];
  expect(operationsOverview(data,'2026-12-24').dayStatus).toBe('일 마감 완료');
  data.calendar[0].isOpen=false;
  expect(operationsOverview(data,'2026-12-24').dayStatus).toBe('휴무로 등록됨');
 });
 it('does not confuse zero cost with absent cost or include inactive materials',()=>{
  const data=emptyDataset('2026-12-24');
  data.materials=[{materialId:'a',name:'A',unit:'ml'},{materialId:'b',name:'B',unit:'ml',active:false},{materialId:'c',name:'C',unit:'ml'}];
  data.priceHistory=[{materialId:'a',effectiveDate:'2026-12-01',packPrice:0,packQuantity:1},{materialId:'c',effectiveDate:'2027-01-01',packPrice:10,packQuantity:1}];
  expect(operationsOverview(data,'2026-12-24').missingPrices.map(x=>x.materialId)).toEqual(['c']);
 });
 it('flags expiry only for usable batches and today sales only',()=>{
  const data=emptyDataset('2026-12-01');
  data.productionBatches=[{batchId:'a',status:'사용 가능',expiryDate:'2026-12-24'},{batchId:'b',status:'제조·발효 중',expiryDate:'2026-12-01'}];
  data.sales=[{date:'2026-12-24',netSales:15000,quantity:2},{date:'2026-12-23',netSales:10000,quantity:1}];
  const result=operationsOverview(data,'2026-12-24');
  expect(result.expiringBatches.map(x=>x.batchId)).toEqual(['a']);
  expect(result.todaySales).toBe(15000);expect(result.todayQuantity).toBe(2);expect(result.runningBatches).toHaveLength(1);
 });
 it('checks the latest effective price rather than a valid historical or future price',()=>{
  const data=emptyDataset('2026-12-24');
  data.materials=[{materialId:'a',name:'A',unit:'ml'}];
  data.priceHistory=[
   {materialId:'a',effectiveDate:'2026-12-01',packPrice:100,packQuantity:10},
   {materialId:'a',effectiveDate:'2027-01-01',packPrice:100,packQuantity:10},
   {materialId:'a',effectiveDate:'2026-12-20',packPrice:'',packQuantity:10},
  ];
  expect(operationsOverview(data,'2026-12-24').missingPrices.map(x=>x.materialId)).toEqual(['a']);
  data.priceHistory[2].packPrice=0;
  data.priceHistory[1].packPrice=-1;
  expect(operationsOverview(data,'2026-12-24').missingPrices).toEqual([]);
 });
 it.each([null,undefined,'',' ', -1,NaN,Infinity,'invalid',true])('flags an invalid latest price %s',packPrice=>{
  const data=emptyDataset('2026-12-24');
  data.materials=[{materialId:'a',name:'A',unit:'ml'}];
  data.priceHistory=[{materialId:'a',effectiveDate:'2026-12-01',packPrice,packQuantity:1}];
  expect(operationsOverview(data,'2026-12-24').missingPrices).toHaveLength(1);
 });
 it.each([null,undefined,'',' ',0,-1,NaN,Infinity,'invalid',true])('flags invalid pack quantity %s even for explicit zero cost',packQuantity=>{
  const data=emptyDataset('2026-12-24');
  data.materials=[{materialId:'a',name:'A',unit:'ml'}];
  data.priceHistory=[{materialId:'a',effectiveDate:'2026-12-01',packPrice:0,packQuantity}];
  expect(operationsOverview(data,'2026-12-24').missingPrices).toHaveLength(1);
 });
 it('accepts explicit numeric and string zero prices with positive finite pack quantities',()=>{
  const data=emptyDataset('2026-12-24');
  data.materials=[{materialId:'a',name:'A',unit:'ml'},{materialId:'b',name:'B',unit:'ml'}];
  data.priceHistory=[{materialId:'a',effectiveDate:'2026-12-01',packPrice:0,packQuantity:1},{materialId:'b',effectiveDate:'2026-12-01',packPrice:'0',packQuantity:'10'}];
  expect(operationsOverview(data,'2026-12-24').missingPrices).toEqual([]);
 });
});
