// In-memory Apps Script book for offline checks. No external APIs.
function sheet(values) {
  let capacity=10;
  const formulas=[];
  return {values,formulas,
    getLastRow:()=>values.length,getLastColumn:()=>values[0]?.length||0,
    getMaxRows:()=>capacity,insertRowsAfter(at,n){capacity+=n},
    setFrozenRows(){},setColumnWidth(){},setColumnWidths(){},
    getDataRange(){return this.getRange(1,1,this.getLastRow(),this.getLastColumn())},
    getRange(row,col,h=1,w=1) {
      const slice=arr=>arr.slice(row-1,row-1+h).map(v=>v.slice(col-1,col-1+w));
      return {getValues:()=>slice(values),getDisplayValues:()=>slice(values).map(r=>r.map(String)),
        getFormulas:()=>slice(formulas),setNumberFormat(){},setBackground(){},
        setValue(value){this.setValues([[value]])},
        setValues(block) {
          if (h!==block.length || block.some(r=>r.length!==w)) throw Error('size');
          for (let i=0;i<h;i++) {
            const dest=values[row-1+i]||=[];
            block[i].forEach((v,j)=>dest[col-1+j]=v);
          }
        }
      };
    }
  };
}

function draftBook(ledger) {
  const tabs={StripeContracts:sheet(ledger)};
  return {tabs,getId:()=>'book',getSheetByName:name=>tabs[name]||null,
    insertSheet(name) {
      if (!['TFG_MigrationDrafts','TFG_MigrationArchive'].includes(name) || tabs[name]) throw Error('unexpected write');
      return tabs[name]=sheet([]);
    }
  };
}
module.exports={sheet,draftBook};
