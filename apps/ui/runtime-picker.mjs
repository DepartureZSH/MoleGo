import {runtimeCatalog,normalizeRuntimeSearch,runtimeLabelsFromSidecar} from '@ownwe/schema/runtime-catalog';
import {esc} from '../workbench.mjs';
import {icon} from './icons.mjs';

export function runtimePicker(selected,sidecar){
 const labels=runtimeLabelsFromSidecar(sidecar);
 const options=[...runtimeCatalog,...[...selected].filter(id=>!runtimeCatalog.some(entry=>entry.id===id)).map(id=>({id,name:labels[id]||id,category:'自定义环境',description:'本委托约定的执行环境',aliases:[],custom:true}))];
 const option=entry=>`<label class="composer-runtime-option" data-runtime-option data-runtime-id="${esc(entry.id)}" data-runtime-name="${esc(entry.name)}" data-runtime-aliases="${esc(JSON.stringify([entry.id,entry.name,...entry.aliases].map(normalizeRuntimeSearch)))}" data-runtime-search="${esc(normalizeRuntimeSearch([entry.id,entry.name,entry.category,...entry.aliases].join(' ')))}"${entry.custom?' data-runtime-custom':''}><input type="checkbox" name="runtime[]" value="${esc(entry.id)}"${selected.has(entry.id)?' checked':''}><span><strong>${esc(entry.name)}</strong><small>${esc(entry.description)}</small></span><em>${esc(entry.category)}</em></label>`;
 return `<fieldset class="composer-runtimes" data-composer-runtimes aria-describedby="composer-runtime-hint composer-runtime-error">
  <legend>Agent 执行环境 <span>可多选</span></legend>
  <p id="composer-runtime-hint" class="composer-term-hint">选择本次委托适用的环境，至少一项。常见目录之外，也可以自定义。</p>
  <input type="hidden" name="runtime[]" value=""><input type="hidden" name="runtimeLabels" value="${esc(JSON.stringify(labels))}">
  <div class="runtime-selection-head"><span>已选择 <b data-runtime-selected-count>${selected.size}</b></span><small>搜索不会清除已选项</small></div>
  <div class="runtime-selected" data-runtime-selected aria-label="已选择的执行环境">${options.filter(entry=>selected.has(entry.id)).map(entry=>`<button type="button" class="runtime-chip" data-runtime-remove="${esc(entry.id)}" aria-label="移除 ${esc(entry.name)}"><span>${esc(entry.name)}</span>${icon('close')}</button>`).join('')}</div>
  <div class="runtime-search-box">${icon('search')}<input id="composer-runtime-search" type="search" placeholder="搜索名称、别名或类别" aria-label="搜索 Agent 执行环境" aria-controls="composer-runtime-options" autocomplete="off" data-runtime-search-input><button type="button" data-runtime-clear aria-label="清除执行环境搜索" hidden>${icon('close')}</button></div>
  <div class="runtime-results-head"><span>常见环境与自定义</span><small data-runtime-result-count role="status" aria-live="polite">${options.length} 项</small></div>
  <div class="composer-runtime-grid" id="composer-runtime-options">${options.map(option).join('')}</div>
  <div class="runtime-search-empty" data-runtime-empty hidden><strong>没有找到匹配环境</strong><p>试试其他名称，或添加自己的执行环境。</p><button type="button" class="button secondary" data-runtime-use-search>使用搜索词自定义</button></div>
  <div class="runtime-custom"><label for="composer-runtime-custom">添加自定义环境 <small>例如：团队内部 Agent / 自建工作流</small></label><div class="runtime-custom-control"><input id="composer-runtime-custom" type="text" maxlength="80" placeholder="输入环境名称" autocomplete="off" aria-describedby="runtime-custom-feedback" data-runtime-custom-input><button type="button" class="button secondary" data-runtime-add>添加</button></div><p id="runtime-custom-feedback" class="composer-term-hint" role="status" aria-live="polite" data-runtime-custom-feedback>自定义项仅保存在本委托中。</p></div>
  <p id="composer-runtime-error" class="composer-field-error" role="alert" hidden>请至少选择一种 Agent 执行环境。</p>
 </fieldset>`;
}
