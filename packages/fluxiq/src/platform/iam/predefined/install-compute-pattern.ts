/**
 * The install's own compute: every `compute` FRN with an empty workspace segment (`frn:fluxiq:compute::install/this`,
 * install pools, hosts and cloud accounts). A workspace's bring-your-own compute (`frn:fluxiq:compute:<ws>:...`) is
 * not matched: it is that workspace's content.
 */
export const IAM_INSTALL_COMPUTE_PATTERN = "frn:fluxiq:compute::*";
