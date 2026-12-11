import { ContractStateTransition } from './contract-state-transition';
import { contractStateFinancialPolicy, StateFinancialSnapshot } from './contract-state-policy';

const id='10000000-0000-4000-8000-000000000001';
const actor='20000000-0000-4000-8000-000000000001';
const key='30000000-0000-4000-8000-000000000001';
const user=(role='administrador')=>({id:actor,activo:true,roles:{nombre:role}});
const pay=(state='Validado',amount='100.00')=>({id:'payment',monto:amount,estados_pago:{nombre:state}});
const obligation=(amount:string|null='100.00',paid='100.00',due='2099-01-01',state='Pendiente')=>({
  id:'obligation',monto_esperado:amount,fecha_vencimiento:new Date(due),estados_pago_programado:{nombre:state},pagos:paid==='0'?[]:[pay('Validado',paid)],
});
const empty:StateFinancialSnapshot={obligaciones:[],pagos:[],comisiones:0,cortes:0,dispersiones:0};

describe('Contract state conservative financial policy',()=>{
  it.each([
    ['no obligations',empty,true],
    ['covered',{...empty,obligaciones:[obligation()],pagos:[pay()]},true],
    ['cancelled without payments',{...empty,obligaciones:[obligation('100.00','0','2099-01-01','Cancelado')]},true],
    ['pending',{...empty,obligaciones:[obligation('100.00','0')]},false],
    ['partially validated',{...empty,obligaciones:[obligation('100.00','40.00')]},false],
    ['overdue',{...empty,obligaciones:[obligation('100.00','0','2000-01-01')]},false],
    ['unknown amount',{...empty,obligaciones:[obligation(null,'0')]},false],
    ['overpayment',{...empty,obligaciones:[obligation('100.00','120.00')]},false],
    ['cancelled with payments',{...empty,obligaciones:[obligation('100.00','40.00','2099-01-01','Cancelado')]},false],
    ['under review',{...empty,pagos:[pay('Pendiente de revisión financiera')]},false],
    ['awaiting authorization',{...empty,pagos:[pay('Pendiente de autorización')]},false],
    ['unknown payment state',{...empty,pagos:[{estados_pago:null}]},false],
    ['rejected payment history',{...empty,pagos:[pay('Rechazado')]},true],
    ['financial history',{...empty,comisiones:3,cortes:1,dispersiones:2},true],
  ] as const)('%s',(_label,snapshot,allowed)=>{
    const before=JSON.stringify(snapshot);
    expect(contractStateFinancialPolicy(snapshot as StateFinancialSnapshot).permitido).toBe(allowed);
    expect(JSON.stringify(snapshot)).toBe(before);
  });
});

describe('Contract state transaction and audit (in-memory persistence)',()=>{
  let db:any,tx:any,service:ContractStateTransition;
  let state:string,ready:boolean,history:any[],snapshot:StateFinancialSnapshot;
  let auditFailure:boolean,casFailure:boolean;
  beforeEach(()=>{
    state='Activo';ready=true;history=[];snapshot={...empty};auditFailure=false;casFailure=false;
    const readOnly=(rows:()=>unknown)=>({findMany:jest.fn(async()=>rows()),count:jest.fn(async()=>0),
      create:jest.fn(),update:jest.fn(),updateMany:jest.fn(),delete:jest.fn(),deleteMany:jest.fn()});
    tx={
      $queryRaw:jest.fn(async(q:any)=>{
        if(q.sql.includes('FROM public.pagos WHERE')) return snapshot.pagos.map((p:any)=>({id:p.id}));
        if(q.sql.includes('FROM public.pagos_programados WHERE')) return snapshot.obligaciones.map((p:any)=>({id:p.id}));
        if(q.sql.includes('FROM public.historial_estados_contrato')){
          return history.filter(h=>h.request===q.values[1]).map(h=>({cambiado_por:h.actor,motivo:h.reason,estado:h.state}));
        }
        return [];
      }),
      $executeRaw:jest.fn(async(q:any)=>{
        if(auditFailure)throw Error('audit unavailable');
        history.push({state,actor:q.values[3],request:q.values[4],reason:q.values[5]});return 1;
      }),
      contratos:{
        findUnique:jest.fn(async()=>({estado_contrato_id:state==='Activo'?701:702,estados_contratos:{nombre:state}})),
        updateMany:jest.fn(async({where,data}:any)=>{
          if(casFailure||where.estado_contrato_id!==(state==='Activo'?701:702))return{count:0};
          state=data.estado_contrato_id===702?'Finalizado':'Cancelado';return{count:1};
        }),
      },
      estados_contratos:{findUnique:jest.fn(async({where}:any)=>({id:where.nombre==='Finalizado'?702:703}))},
      pagos_programados:readOnly(()=>snapshot.obligaciones),pagos:readOnly(()=>snapshot.pagos),
      comisiones:readOnly(()=>[]),detalle_corte:readOnly(()=>[]),dispersiones_comision:readOnly(()=>[]),
    };
    tx.comisiones.count.mockImplementation(async()=>snapshot.comisiones);
    tx.detalle_corte.count.mockImplementation(async()=>snapshot.cortes);
    tx.dispersiones_comision.count.mockImplementation(async()=>snapshot.dispersiones);
    let queue=Promise.resolve();
    db={
      $queryRaw:jest.fn(async()=>[{disponible:ready}]),contratos:tx.contratos,
      $transaction:jest.fn(async(fn:any)=>{
        const previous=queue;let release!:()=>void;queue=new Promise<void>(resolve=>{release=resolve;});await previous;
        const oldState=state,oldHistory=[...history];
        try{return await fn(tx);}catch(e){state=oldState;history=oldHistory;throw e;}finally{release();}
      }),
    };
    service=new ContractStateTransition(db);
  });
  function assertFinanceUntouched(){
    for(const name of ['pagos_programados','pagos','comisiones','detalle_corte','dispersiones_comision']){
      for(const method of ['create','update','updateMany','delete','deleteMany'])expect(tx[name][method]).not.toHaveBeenCalled();
    }
  }
  it.each(['administrador','administrador financiero'])('%s can finish with covered obligations and retained financial history',async role=>{
    snapshot={...empty,obligaciones:[obligation()],pagos:[pay()],comisiones:3,cortes:1,dispersiones:2};
    await service.change(id,{estado:'Finalizado',solicitud_id:key},user(role));
    expect(state).toBe('Finalizado');expect(history).toHaveLength(1);
    expect(tx.estados_contratos.findUnique).toHaveBeenCalledWith({where:{nombre:'Finalizado'},select:{id:true}});
    expect(tx.$queryRaw.mock.calls.slice(0,3).map(([q]:any[])=>q.sql)).toEqual([expect.stringContaining('FROM public.pagos WHERE'),expect.stringContaining('FROM public.pagos_programados WHERE'),expect.stringContaining('FROM public.contratos WHERE')]);
    expect(tx.$queryRaw.mock.calls.slice(0,3).every(([q]:any[])=>q.sql.includes('FOR UPDATE'))).toBe(true);
    expect(tx.contratos.updateMany.mock.calls[0][0]).toEqual({where:{id,estado_contrato_id:701},data:{estado_contrato_id:702}});
    assertFinanceUntouched();
  });
  it('cancels with a required trimmed motive',async()=>{
    await service.change(id,{estado:'Cancelado',solicitud_id:key,motivo:'  Decisión empresarial  '},user());
    expect(state).toBe('Cancelado');expect(history[0].reason).toBe('Decisión empresarial');assertFinanceUntouched();
  });
  it.each([undefined,'','   '])('rejects missing cancellation reason %s',async motivo=>{
    await expect(service.change(id,{estado:'Cancelado',solicitud_id:key,motivo},user())).rejects.toMatchObject({status:400});
    expect(db.$transaction).not.toHaveBeenCalled();
  });
  it('denies advisor and inactive administrators',async()=>{
    await expect(service.change(id,{estado:'Finalizado',solicitud_id:key},user('asesor'))).rejects.toMatchObject({status:403});
    await expect(service.change(id,{estado:'Finalizado',solicitud_id:key},{...user(),activo:false})).rejects.toMatchObject({status:403});
  });
  it('blocks absent migration before any state or history write',async()=>{
    ready=false;
    expect(await service.options(id,user())).toEqual({disponible:false});
    await expect(service.change(id,{estado:'Finalizado',solicitud_id:key},user())).rejects.toMatchObject({status:503});
    expect(db.$transaction).not.toHaveBeenCalled();expect(state).toBe('Activo');expect(history).toHaveLength(0);
  });
  it.each(['Finalizado','Cancelado','Borrador','Pendiente de aprobación'])('does not reopen or convert %s',async current=>{
    state=current;
    await expect(service.change(id,{estado:current==='Finalizado'?'Cancelado':'Finalizado',solicitud_id:key,motivo:'Motivo'},user())).rejects.toMatchObject({status:409});
    expect(state).toBe(current);expect(history).toHaveLength(0);assertFinanceUntouched();
  });
  it('rejects Activo as a destination and missing contracts',async()=>{
    await expect(service.change(id,{estado:'Activo',solicitud_id:key} as any,user())).rejects.toMatchObject({status:400});
    tx.contratos.findUnique.mockResolvedValueOnce(null);
    await expect(service.change(id,{estado:'Finalizado',solicitud_id:key},user())).rejects.toMatchObject({status:404});
  });
  it.each([
    { ...empty,obligaciones:[obligation('100.00','40.00')] },
    { ...empty,obligaciones:[obligation('100.00','0','2000-01-01')] },
    { ...empty,pagos:[pay('Pendiente de revisión financiera')] },
  ])('blocks unresolved dependencies with no writes',async input=>{
    snapshot=input;
    await expect(service.change(id,{estado:'Finalizado',solicitud_id:key},user())).rejects.toMatchObject({status:409});
    expect(state).toBe('Activo');expect(history).toHaveLength(0);assertFinanceUntouched();
  });
  it('retries an identical request with exactly one audit event',async()=>{
    const dto={estado:'Finalizado' as const,solicitud_id:key};
    await service.change(id,dto,user());await service.change(id,dto,user());
    expect(history).toHaveLength(1);expect(tx.contratos.updateMany).toHaveBeenCalledTimes(1);
  });
  it('rejects reusing a request with another actor or reason',async()=>{
    await service.change(id,{estado:'Cancelado',solicitud_id:key,motivo:'Motivo original'},user());
    await expect(service.change(id,{estado:'Cancelado',solicitud_id:key,motivo:'Otro motivo'},user())).rejects.toMatchObject({status:409});
    await expect(service.change(id,{estado:'Cancelado',solicitud_id:key,motivo:'Motivo original'},{...user(),id:'other'})).rejects.toMatchObject({status:409});
    expect(history).toHaveLength(1);
  });
  it('serializes competing administrators in the transaction mock',async()=>{
    const result=await Promise.allSettled([
      service.change(id,{estado:'Finalizado',solicitud_id:key},user()),
      service.change(id,{estado:'Cancelado',solicitud_id:'30000000-0000-4000-8000-000000000002',motivo:'Motivo'},user('administrador financiero')),
    ]);
    expect(result.map(r=>r.status)).toEqual(['fulfilled','rejected']);expect(history).toHaveLength(1);assertFinanceUntouched();
  });
  it('rejects new financial rows outside the locked snapshot',async()=>{
    tx.pagos.findMany.mockResolvedValueOnce([pay()]);
    await expect(service.change(id,{estado:'Finalizado',solicitud_id:key},user())).rejects.toMatchObject({status:409});
    expect(state).toBe('Activo');expect(history).toHaveLength(0);assertFinanceUntouched();
  });
  it('does not create history on CAS conflicts',async()=>{
    casFailure=true;
    await expect(service.change(id,{estado:'Finalizado',solicitud_id:key},user())).rejects.toMatchObject({status:409});
    expect(state).toBe('Activo');expect(history).toHaveLength(0);
  });
  it('rolls back state when audit insertion fails in the transaction mock',async()=>{
    auditFailure=true;
    await expect(service.change(id,{estado:'Finalizado',solicitud_id:key},user())).rejects.toThrow('audit unavailable');
    expect(state).toBe('Activo');expect(history).toHaveLength(0);assertFinanceUntouched();
  });
});
