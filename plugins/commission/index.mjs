import {storage} from '../../services/core/store.mjs';
import {collaboration} from '../../services/core/collaboration.mjs';

export const commission={
  open(config){return storage(config.path,config.origin,config)},
  attach(orders,auth,origin){return collaboration({db:orders.db,orders,auth,origin})},
  owns(resource){return /^(board|compose|demands|showcase|workspaces|issues|todos|sync|commands|reputation|workbench|publisher|fulfiller|admin\/orders|network\/showcase)(\/|$)/.test(resource)}
};
